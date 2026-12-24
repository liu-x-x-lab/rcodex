import assert from "node:assert/strict"
import test from "node:test"
import {
  clampQuotaPercent,
  getRemainingQuotaBarClass,
  getRemainingQuotaVariant,
} from "../src/lib/quota-meter.ts"

test("clampQuotaPercent bounds values to 0..100", () => {
  assert.equal(clampQuotaPercent(undefined), 0)
  assert.equal(clampQuotaPercent(Number.NaN), 0)
  assert.equal(clampQuotaPercent(-8), 0)
  assert.equal(clampQuotaPercent(91.4), 91)
  assert.equal(clampQuotaPercent(120), 100)
})

test("remaining quota semantic colors match battery thresholds", () => {
  assert.equal(getRemainingQuotaVariant(100), "success")
  assert.equal(getRemainingQuotaVariant(31), "success")
  assert.equal(getRemainingQuotaVariant(30), "warning")
  assert.equal(getRemainingQuotaVariant(11), "warning")
  assert.equal(getRemainingQuotaVariant(10), "danger")
  assert.equal(getRemainingQuotaVariant(0), "danger")

  assert.equal(getRemainingQuotaBarClass(60), "bg-success")
  assert.equal(getRemainingQuotaBarClass(20), "bg-warning")
  assert.equal(getRemainingQuotaBarClass(5), "bg-destructive")
})
