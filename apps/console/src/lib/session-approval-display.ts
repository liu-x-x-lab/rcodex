import type { SessionPendingApproval } from "./sessions-api.ts"

export const COMPUTER_USE_HUMAN_INPUT_METHOD = "computer-use-human-input"

export function isComputerUseHumanInputApproval(
  approval: Pick<SessionPendingApproval, "requestMethod" | "method">
): boolean {
  return (
    approval.requestMethod === COMPUTER_USE_HUMAN_INPUT_METHOD ||
    approval.method === COMPUTER_USE_HUMAN_INPUT_METHOD
  )
}

export interface PendingApprovalDisplay {
  isHumanBrowserInput: boolean
  title: string
  reasonText: string
  commandText: string
  approveLabel: string
}

export function resolveApprovalMethodLabel(rawMethod: string): string {
  const method = rawMethod.trim().toLowerCase()
  if (!method) return ""
  if (method === COMPUTER_USE_HUMAN_INPUT_METHOD) return "浏览器任务需要人工接管"
  if (method.includes("command") || method.includes("exec")) return "命令执行授权"
  if (method.includes("filechange") || method.includes("patch") || method.includes("write") || method.includes("edit")) {
    return "文件变更授权"
  }
  if (method.includes("elicitation") || method.includes("userinput") || method.includes("request_user_input")) {
    return "等待你的输入确认"
  }
  if (method.includes("permission")) return "权限授权请求"
  if (method.includes("approval")) return "待授权操作"
  return ""
}

/** 统一收敛待处理审批文案，避免暴露 `computer-use-human-input` 等内部英文方法名。 */
export function formatPendingApprovalDisplay(
  approval: SessionPendingApproval
): PendingApprovalDisplay {
  const isHumanBrowserInput = isComputerUseHumanInputApproval(approval)
  const summary = approval.summary?.trim() || approval.title?.trim() || ""
  const method = approval.requestMethod?.trim() || approval.method?.trim() || ""
  const friendlyMethod = resolveApprovalMethodLabel(method)
  const title = isHumanBrowserInput
    ? summary || "浏览器任务需要人工接管"
    : summary || friendlyMethod || "待授权操作"
  const commandText = approval.command?.trim() || approval.description?.trim() || ""
  const reason = approval.reason?.trim() || ""
  const reasonText =
    reason && reason !== title && reason !== commandText
      ? reason
      : isHumanBrowserInput && !commandText
        ? "浏览器已暂停，请接管后完成当前操作"
        : ""
  return {
    isHumanBrowserInput,
    title,
    reasonText,
    commandText,
    approveLabel: isHumanBrowserInput ? "同意并接管" : "允许本次",
  }
}

export function formatApprovalResolvedLabel(
  approval: Record<string, unknown>,
  readStr: (value: unknown) => string
): string {
  const rawMethod = readStr(approval.requestMethod) || readStr(approval.method)
  const fallbackMethod =
    rawMethod === COMPUTER_USE_HUMAN_INPUT_METHOD
      ? "浏览器任务需要人工接管"
      : rawMethod
  return (
    readStr(approval.summary) ||
    readStr(approval.title) ||
    readStr(approval.command) ||
    fallbackMethod ||
    "权限审批"
  )
}
