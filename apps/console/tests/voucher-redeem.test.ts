import assert from "node:assert/strict"
import test from "node:test"
import { GatewayApiError } from "../src/lib/gateway-api.ts"
import { translateConsoleText } from "../src/lib/i18n-en.ts"
import {
  getVoucherError,
  getVoucherMode,
  isVoucherKeyValid,
  normalizeVoucherKey,
  VOUCHER_KEY_MAX_LENGTH,
} from "../src/lib/voucher-redeem.ts"

test("体验码与个人 Key 支持折行粘贴，按清理后的内容限制长度和字符范围", () => {
  for (const [raw, normalized] of [
    [" \tRCX1.AB-\r\n_CD ", "RCX1.AB-_CD"],
    ["\r\n sk-\ttest_key ", "sk-test_key"],
  ]) {
    assert.equal(normalizeVoucherKey(raw), normalized)
    assert.equal(isVoucherKeyValid(normalized), true)
  }
  const maxLengthKey = `sk-${"x".repeat(VOUCHER_KEY_MAX_LENGTH - 3)}`
  const maxLengthTrial = `RCX1.${"x".repeat(VOUCHER_KEY_MAX_LENGTH - 5)}`
  assert.equal(isVoucherKeyValid(maxLengthKey), true)
  assert.equal(isVoucherKeyValid(normalizeVoucherKey(`\n${maxLengthTrial} `)), true)
  for (const apiKey of ["sk-", "sk-ardQ**********onxc", "RCX1.", "RCX1.abc=", "RCX1.ab+c", "RCX-ABCDE-ABCDE", "sk-测试", `${maxLengthKey}x`, `${maxLengthTrial}x`]) {
    assert.equal(isVoucherKeyValid(apiKey), false)
  }
})

test("新的体验状态优先，旧 Gateway 可仅用 configured 字段", () => {
  assert.equal(getVoucherMode({ configured: false }), "unactivated")
  assert.equal(getVoucherMode({ configured: true }), "personal_key")
  assert.equal(getVoucherMode({ configured: true, mode: "trial_encrypted" }), "trial_encrypted")
  assert.equal(getVoucherMode({ configured: true, mode: "unactivated" }), "unactivated")
})

test("Key 错误只展示已知可翻译文案，并区分验证失败与保存后生效失败", () => {
  const invalid = new GatewayApiError(
    "untrusted response",
    400,
    "UPGRADE_KEY_INVALID"
  )
  assert.match(getVoucherError(invalid), /验证未通过/)
  assert.match(
    translateConsoleText(getVoucherError(invalid), "en"),
    /Key verification failed/
  )
  const saved = new GatewayApiError(
    "untrusted response",
    502,
    "UPSTREAM_UNAVAILABLE",
    { saved: true }
  )
  assert.match(getVoucherError(saved), /配置已保存/)
  assert.match(translateConsoleText(getVoucherError(saved), "en"), /Configuration saved/)
  assert.match(
    getVoucherError(new Error("untrusted response")),
    /无法确认/
  )
  assert.match(getVoucherError(new GatewayApiError("", 429)), /操作过于频繁/)
  assert.match(getVoucherError(new GatewayApiError("", 502, "UPGRADE_KEY_UNREACHABLE")), /无法连接中转站/)
  for (const [status, code, expected] of [
    [400, "VOUCHER_INVALID", /体验码无效/],
    [409, "VOUCHER_EXPIRED", /体验码已到期/],
  ] as const) {
    const message = getVoucherError(new GatewayApiError("untrusted response", status, code))
    assert.match(message, expected)
    assert.notEqual(translateConsoleText(message, "en"), message)
  }
})

test("新旧体验码服务错误使用同一条双语提示，且不回显凭据", () => {
  const modelKey = "sk-test-only-voucher-model-key"
  for (const code of ["VOUCHER_SERVICE_UNAVAILABLE", "VOUCHER_SECRET_UNCONFIGURED"]) {
    const error = new GatewayApiError(modelKey, 503, code, { apiKey: modelKey })
    const message = getVoucherError(error)
    assert.equal(message, "体验码兑换服务暂不可用，请稍后重试")
    assert.equal(
      translateConsoleText(message, "en"),
      "Trial code redemption is temporarily unavailable. Please try again later."
    )
  }
})
