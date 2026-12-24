import assert from "node:assert/strict"
import test from "node:test"
import { formatCompactTokens } from "../src/lib/usage-tokens.ts"

test("用量数字按十进制进位，保留有效小数", () => {
  const cases: [number | undefined, string][] = [
    [undefined, "0"], [NaN, "0"], [Infinity, "0"], [0, "0"], [999, "999"],
    [1_000, "1K"], [12_500, "12.5K"], [999_949, "999.9K"], [999_950, "1M"],
    [1_005_000, "1.01M"], [12_300_000, "12.3M"], [999_994_999, "999.99M"],
    [999_995_000, "1B"], [1_235_000_000, "1.24B"], [-1_200_000_000, "-1.2B"],
  ]
  for (const [value, expected] of cases) assert.equal(formatCompactTokens(value), expected)
})

import {
  DEFAULT_USAGE_PERIOD,
  formatUsageTrendKey,
  isUsageCacheFresh,
  PERIOD_OPTIONS,
  usageDayKey,
} from "../src/lib/usage-periods.ts"

test("用量默认周期为今天，周期选项仍按既定顺序排列", () => {
  assert.equal(DEFAULT_USAGE_PERIOD, "today")
  assert.equal(PERIOD_OPTIONS[0]?.value, DEFAULT_USAGE_PERIOD)
  assert.deepEqual(PERIOD_OPTIONS.map(({ value, label }) => [value, label]), [
    ["today", "今天"], ["yesterday", "昨天"], ["this_week", "本周"], ["this_month", "本月"],
    ["7d", "7 天"], ["14d", "14 天"], ["30d", "30 天"], ["all", "全部"],
  ])
})

test("小时桶转本地时间，日期与异常值保持原样", () => {
  assert.equal(formatUsageTrendKey(new Date(2026, 0, 2, 3).toISOString()), "2026-01-02 03:00")
  assert.equal(formatUsageTrendKey("2026-01-02"), "2026-01-02")
  assert.equal(formatUsageTrendKey("invalidT"), "invalidT")
})

test("用量缓存满 30 秒或跨本地午夜即失效", () => {
  const date = new Date(2026, 0, 1, 23, 59, 50)
  const entry = { at: date.getTime(), dayKey: usageDayKey(date) }
  assert.equal(entry.dayKey, "2026-01-01")
  assert.equal(isUsageCacheFresh(entry, new Date(entry.at + 9999)), true)
  assert.equal(isUsageCacheFresh(entry, new Date(entry.at + 10000)), false)
  date.setHours(12)
  entry.at = date.getTime()
  assert.equal(isUsageCacheFresh(entry, new Date(entry.at + 29999)), true)
  assert.equal(isUsageCacheFresh(entry, new Date(entry.at + 30000)), false)
})
