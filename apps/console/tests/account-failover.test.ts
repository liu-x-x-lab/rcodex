import assert from "node:assert/strict"
import test from "node:test"
import {
  formatAccountCooldownBadge,
  resolveAccountCooldowns,
  resolveQuotaCooldowns,
} from "../src/lib/quota-summary.ts"
import { buildSessionTimeline } from "../src/lib/sessions-api.ts"
import { translateConsoleText } from "../src/lib/i18n-en.ts"

test("resolveAccountCooldowns filters expired entries and deduplicates by scopeKey", () => {
  const nowMs = Date.parse("2026-12-14T12:00:00.000Z")
  const activeUntil = "2026-12-14T12:25:00.000Z"
  const expiredUntil = "2026-12-14T11:55:00.000Z"

  const list = resolveAccountCooldowns(
    {
      cooldown: {
        active: true,
        scopeKey: "gemini",
        scopeLabel: "Gemini",
        cooldownUntil: activeUntil,
        remainingSeconds: 1500,
      },
      cooldowns: [
        {
          active: true,
          scopeKey: "gemini",
          scopeLabel: "Gemini",
          cooldownUntil: activeUntil,
          remainingSeconds: 1500,
        },
        {
          active: true,
          scopeKey: "claude",
          scopeLabel: "Claude",
          cooldownUntil: expiredUntil,
          remainingSeconds: 0,
        },
      ],
    },
    nowMs
  )

  assert.equal(list.length, 1)
  assert.equal(list[0].scopeKey, "gemini")
  assert.equal(list[0].scopeLabel, "Gemini")
})

test("resolveQuotaCooldowns extracts cooldowns from top-level and nested snapshots", () => {
  const nowMs = Date.parse("2026-12-14T12:00:00.000Z")
  const activeUntil = "2026-12-14T12:30:00.000Z"

  const agy = resolveQuotaCooldowns(
    {
      providerId: "agy-1",
      kind: "antigravity",
      antigravity: {
        installed: true,
        loggedIn: true,
        cooldowns: [
          {
            active: true,
            scopeKey: "gemini",
            scopeLabel: "Gemini",
            cooldownUntil: activeUntil,
            remainingSeconds: 1800,
          },
        ],
      },
    },
    nowMs
  )
  assert.equal(agy.length, 1)
  assert.equal(agy[0].scopeKey, "gemini")

  const codex = resolveQuotaCooldowns(
    {
      providerId: "codex-1",
      kind: "rate-limits",
      cooldown: {
        active: true,
        scopeKey: "*",
        cooldownUntil: activeUntil,
        remainingSeconds: 1800,
      },
    },
    nowMs
  )
  assert.equal(codex.length, 1)
  assert.equal(codex[0].scopeKey, "*")
})

test("formatAccountCooldownBadge formats global and scoped badges concisely", () => {
  const sameDayNowMs = new Date(2026, 11, 14, 14, 5, 0).getTime()
  const dt = new Date(2026, 11, 14, 14, 20, 0)
  const expectedTime = `${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`

  assert.equal(
    formatAccountCooldownBadge(
      {
        active: true,
        scopeKey: "*",
        cooldownUntil: dt.toISOString(),
        remainingSeconds: 900,
      },
      { nowMs: sameDayNowMs }
    ),
    `冷却中 · 预计 ${expectedTime} 恢复（约 15分）`
  )
  assert.equal(
    formatAccountCooldownBadge(
      {
        active: true,
        scopeKey: "gemini",
        scopeLabel: "Gemini",
        cooldownUntil: dt.toISOString(),
        remainingSeconds: 900,
      },
      { nowMs: sameDayNowMs }
    ),
    `Gemini 冷却中 · ${expectedTime} 恢复`
  )
  assert.equal(
    formatAccountCooldownBadge(
      {
        active: true,
        scopeKey: "gemini",
        scopeLabel: "Gemini",
        cooldownUntil: dt.toISOString(),
        remainingSeconds: 900,
      },
      { isEnglish: true, nowMs: sameDayNowMs }
    ),
    `Gemini cooling · ${expectedTime}`
  )
  assert.equal(
    formatAccountCooldownBadge(
      {
        active: true,
        scopeKey: "*",
        cooldownUntil: dt.toISOString(),
        remainingSeconds: 900,
      },
      { isEnglish: true, nowMs: sameDayNowMs }
    ),
    `Cooldown · Resets ${expectedTime} (~15m)`
  )

  // 跨自然日（例如周限重置在数天后）：同年补全月日，跨年附年份
  const crossDayNowMs = new Date(2026, 11, 15, 14, 0, 0).getTime()
  const crossDayTarget = new Date(2026, 11, 18, 14, 4, 0)
  assert.equal(
    formatAccountCooldownBadge(
      {
        active: true,
        scopeKey: "*",
        cooldownUntil: crossDayTarget.toISOString(),
        remainingSeconds: 259440,
      },
      { nowMs: crossDayNowMs }
    ),
    "冷却中 · 预计 12/18 14:04 恢复（约 3天0时）"
  )
  assert.equal(
    formatAccountCooldownBadge(
      {
        active: true,
        scopeKey: "*",
        cooldownUntil: crossDayTarget.toISOString(),
        remainingSeconds: 259440,
      },
      { isEnglish: true, nowMs: crossDayNowMs }
    ),
    "Cooldown · Resets Dec 18 14:04 (~3d 0h)"
  )
  assert.equal(
    formatAccountCooldownBadge(
      {
        active: true,
        scopeKey: "claude",
        scopeLabel: "Claude",
        cooldownUntil: crossDayTarget.toISOString(),
        remainingSeconds: 259440,
      },
      { nowMs: crossDayNowMs }
    ),
    "Claude 冷却中 · 12月18日 14:04 恢复"
  )
  assert.equal(
    formatAccountCooldownBadge(
      {
        active: true,
        scopeKey: "claude",
        scopeLabel: "Claude",
        cooldownUntil: crossDayTarget.toISOString(),
        remainingSeconds: 259440,
      },
      { isEnglish: true, nowMs: crossDayNowMs }
    ),
    "Claude cooling · Dec 18 14:04"
  )

  // 跨年场景
  const crossYearTarget = new Date(2027, 0, 2, 9, 5, 0)
  assert.equal(
    formatAccountCooldownBadge(
      {
        active: true,
        scopeKey: "*",
        cooldownUntil: crossYearTarget.toISOString(),
        remainingSeconds: 1500000,
      },
      { nowMs: crossDayNowMs }
    ),
    "冷却中 · 预计 2027/01/02 09:05 恢复"
  )
  assert.equal(
    formatAccountCooldownBadge(
      {
        active: true,
        scopeKey: "gemini",
        scopeLabel: "Gemini",
        cooldownUntil: crossYearTarget.toISOString(),
        remainingSeconds: 1500000,
      },
      { isEnglish: true, nowMs: crossDayNowMs }
    ),
    "Gemini cooling · Jan 2, 2027 09:05"
  )
})

test("buildSessionTimeline maps account/failover events to non-blocking system notices and deduplicates", () => {
  const { items } = buildSessionTimeline([
    {
      id: "e1",
      message: {
        type: "session-output",
        timestamp: "2026-12-14T12:00:01Z",
        payload: {
          eventType: "account/failover",
          jsonPayload: {
            provider: "codex",
            fromAccountId: "c1",
            fromAccountLabel: "主账号",
            toAccountId: "c2",
            toAccountLabel: "备用号",
            retried: true,
            message: "账号「主账号」额度受限，已自动切换至「备用号」继续",
          },
        },
      },
    },
    {
      id: "e2",
      message: {
        type: "session-output",
        timestamp: "2026-12-14T12:00:02Z",
        payload: {
          eventType: "account/failover",
          jsonPayload: {
            provider: "codex",
            fromAccountId: "c1",
            fromAccountLabel: "主账号",
            toAccountId: "c2",
            toAccountLabel: "备用号",
            retried: true,
            message: "账号「主账号」额度受限，已自动切换至「备用号」继续",
          },
        },
      },
    },
    {
      id: "e3",
      message: {
        type: "session-output",
        timestamp: "2026-12-14T12:00:10Z",
        payload: {
          eventType: "account/failover",
          jsonPayload: {
            provider: "antigravity",
            fromAccountId: "a1",
            fromAccountLabel: "Pro",
            exhausted: true,
            retried: false,
            nextAvailableAccountLabel: "备用号",
            nextAvailableAt: "14:20",
          },
        },
      },
    },
  ])

  const sysItems = items.filter((item) => item.kind === "system")
  assert.equal(sysItems.length, 2)
  assert.equal(sysItems[0].systemTone, "info")
  assert.equal(sysItems[0].content, "账号「主账号」额度受限，已自动切换至「备用号」继续")
  assert.equal(sysItems[1].systemTone, "warning")
  assert.equal(
    sysItems[1].content,
    "当前所有 Antigravity 账号均已达额度上限，最快可用账号「备用号」预计 14:20 恢复"
  )
  assert.equal(
    translateConsoleText(sysItems[1].content, "en").includes("Antigravity"),
    true
  )
})

test("跨天冷却区分周窗口和次日 5h", () => {
  const nowMs = new Date(2026, 11, 19, 17, 27).getTime()
  const cooldown = { active: true, scopeKey: "*", remainingSeconds: 343500,
    cooldownUntil: new Date(2026, 11, 23, 16, 52).toISOString(), windowType: "weekly" as const }
  assert.equal(formatAccountCooldownBadge(cooldown, { nowMs }), "周冷却中 · 预计 12/23 16:52 恢复（约 3天23时）")
  assert.equal(formatAccountCooldownBadge(cooldown, { nowMs, isEnglish: true }), "Weekly cooldown · Resets Dec 23 16:52 (~3d 23h)")
  assert.equal(formatAccountCooldownBadge({ ...cooldown, windowType: "5h",
    cooldownUntil: new Date(2026, 11, 20, 1, 21).toISOString() },
    { nowMs: new Date(2026, 11, 19, 23, 59).getTime() }), "5h 冷却中 · 预计 明日 01:21 恢复（约 1小时22分）")
})

test("账号档位按完整词和优先级识别，未知套餐保留原文", async () => {
  const { resolveAccountTier } = await import("../src/lib/account-tier.ts")
  for (const [raw, label] of Object.entries({
    trial: "Free", go: "Plus", Plus: "Plus", business: "Team", enterprise: "Enterprise",
    "Google AI Pro": "Pro", max: "Max", "pro 200": "PRO 200", PRO_200: "PRO 200",
    "Google AI Ultra": "ULTRA", "20x": "ULTRA", "pro+": "ULTRA", Google: "Google",
  })) assert.equal(resolveAccountTier(raw)?.label, label)
  assert.equal(resolveAccountTier(" "), null)
})
