import { GatewayApiError } from "./gateway-api.ts"
import type { VoucherStatus } from "./platform-api.ts"

export const VOUCHER_KEY_MAX_LENGTH = 4096
const personalKeyPattern = /^sk-[\x21-\x7e]+$/
const trialKeyPattern = /^RCX1\.[A-Za-z0-9_-]+$/

export function normalizeVoucherKey(value: string) {
  return value.replace(/\s+/g, "")
}

export function isVoucherKeyValid(value: string) {
  return value.length <= VOUCHER_KEY_MAX_LENGTH &&
    ((!value.includes("*") && personalKeyPattern.test(value)) || trialKeyPattern.test(value))
}

export function getVoucherMode(status: VoucherStatus) {
  return status.mode ?? (status.configured ? "personal_key" : "unactivated")
}

export function getVoucherError(error: unknown) {
  if (error instanceof GatewayApiError) {
    if (error.status === 429 || error.code === "RATE_LIMITED") {
      return "操作过于频繁，请稍后再试"
    }
    if (error.details?.saved === true) {
      return "配置已保存，但运行环境暂未更新，请稍后重试"
    }
    if (error.code === "VOUCHER_INVALID") return "体验码无效，请核对后重试"
    if (error.code === "VOUCHER_EXPIRED") return "体验码已到期，请使用新的体验码或 Key"
    if (error.code === "VOUCHER_SERVICE_UNAVAILABLE" || error.code === "VOUCHER_SECRET_UNCONFIGURED") {
      return "体验码兑换服务暂不可用，请稍后重试"
    }
    if (error.code === "UPGRADE_KEY_INVALID") {
      return "Key 验证未通过，请确认有效后重试"
    }
    if (error.code === "UPGRADE_KEY_UNREACHABLE") {
      return "无法连接中转站验证 Key，请检查网络后重试"
    }
    if (error.code === "VOUCHER_BUSY") return "操作处理中，请稍后重试"
  }
  return "暂时无法确认 Key 是否已保存，请刷新页面查看"
}
