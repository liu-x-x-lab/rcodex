import assert from "node:assert/strict"
import test from "node:test"
import {
  buildMessageUsageTitle,
  formatCompactTokenCount,
  isMessageUsageEqual,
  normalizeMessageUsage,
  readBotGroupMessageUsage,
} from "../src/lib/message-usage.ts"

test("formatCompactTokenCount formats compact token counts consistently", () => {
  assert.equal(formatCompactTokenCount(undefined), "")
  assert.equal(formatCompactTokenCount(0), "")
  assert.equal(formatCompactTokenCount(620), "620")
  assert.equal(formatCompactTokenCount(12340), "12.3k")
  assert.equal(formatCompactTokenCount(1_250_000), "1.3M")
})

test("normalizeMessageUsage parses valid usage and drops missing or <=0 totalTokens", () => {
  assert.equal(normalizeMessageUsage(undefined), null)
  assert.equal(normalizeMessageUsage({ inputTokens: 0, outputTokens: 0, totalTokens: 0 }), null)
  assert.equal(normalizeMessageUsage({ inputTokens: 50, outputTokens: 10, totalTokens: 0 }), null)

  const parsed = normalizeMessageUsage({
    inputTokens: 10000,
    outputTokens: 2340,
    cachedInputTokens: 8000,
    totalTokens: 12340,
    durationMs: 4200,
    tokensPerSecond: 42.5,
  })
  assert.deepEqual(parsed, {
    inputTokens: 10000,
    outputTokens: 2340,
    cachedInputTokens: 8000,
    totalTokens: 12340,
    durationMs: 4200,
    tokensPerSecond: 42.5,
  })

  assert.deepEqual(readBotGroupMessageUsage({ usage: parsed }), parsed)
})

test("isMessageUsageEqual detects changes in usage fields for polling deduplication", () => {
  const a = { inputTokens: 100, outputTokens: 20, totalTokens: 120, tokensPerSecond: 30.1 }
  const b = { inputTokens: 100, outputTokens: 20, totalTokens: 120, tokensPerSecond: 30.1 }
  const c = { inputTokens: 100, outputTokens: 20, totalTokens: 120, tokensPerSecond: 35.0 }
  assert.equal(isMessageUsageEqual(undefined, undefined), true)
  assert.equal(isMessageUsageEqual(a, undefined), false)
  assert.equal(isMessageUsageEqual(a, b), true)
  assert.equal(isMessageUsageEqual(a, c), false)
})

test("buildMessageUsageTitle omits zero/optional parts cleanly", () => {
  const title = buildMessageUsageTitle(
    { inputTokens: 500, outputTokens: 120, totalTokens: 620 },
    (s) => s
  )
  assert.equal(title, "输入 500 tok · 输出 120 tok · 总计 620 tok")
})
