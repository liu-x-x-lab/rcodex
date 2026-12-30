import { createQuotaController } from "../src/lib/quota-controller.ts"
import type { QuotaSummaryResponse, QuotaSummaryCursor, QuotaTarget } from "../src/lib/platform-api.ts"

import assert from "node:assert/strict"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { createServer } from "vite"
import react from "@vitejs/plugin-react"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import {
  activeFirstQuotaItems,
  resolveAntigravityBucketLabel,
  resolveQuotaEntitlementBadge,
  buildVisibleQuotaItems,
  formatQuotaCheckedAgo,
  getQuotaCacheState,
  getQuotaItemKey,
  matchCodexQuotaSummaryItem,
  resolveCodexResetCreditsAvailable,
  resolveQuotaAccountDisplay,
  resolveRateLimitWindowLabel,
} from "../src/lib/quota-summary.ts"
import type { QuotaSummaryItem } from "../src/lib/platform-api.ts"

test("额度卡片在滚动视口内留白，亮暗主题定位态均无外扩描边，单卡不高亮", async ctx => {
  const server = await createServer({
    configFile: false, plugins: [react()],
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  GlobalRegistrator.register()
  ctx.after(async () => { await server.close(); await GlobalRegistrator.unregister() })
  const { QuotaDetails, quotaPopoverClass } = await server.ssrLoadModule("/src/components/quota-details.tsx")
  assert.match(quotaPopoverClass, /rounded-xl border .*ring-0/)
  const accounts = ["Google AI Pro", "Google AI Ultra"].map((tierName, index) => ({
    providerId: "agy", kind: "antigravity", accountId: String(index), supportsAccountRefresh: true,
    antigravity: { tierName, isActive: index === 1, groups: ["Claude", "Gemini"].map(name => ({
      name, buckets: [{ window: "weekly", remainingPercent: 49 }],
    })) },
  }))
  const render = (items: QuotaSummaryItem[]) => {
    const { body } = document
    body.innerHTML = renderToStaticMarkup(createElement(QuotaDetails, {
      quota: { items, deadlines: new Map() }, selectedProviderId: "agy",
    }))
    const viewport = body.querySelector('[data-slot="scroll-area-viewport"]')!
    assert.ok(viewport.classList.contains("p-2.5"))
    const cards = [...viewport.querySelectorAll("[data-quota-provider]")]
    for (const card of cards) {
      assert.match(card.className, /rounded-lg border p-3/)
      assert.doesNotMatch(card.className, /ring-/)
      assert.ok(card.querySelector("button"))
      assert.match(card.textContent, /Claude周额度49%.*Gemini周额度49%/)
      assert.ok(card.querySelector('[data-slot="progress"]')?.className.includes("bg-foreground/10"))
    }
    return cards
  }
  const [active, backup] = render(accounts)
  assert.equal(active.querySelector('[title="Google AI Ultra"]')?.textContent, "ULTRA")
  assert.ok(active.querySelector('.account-tier-compact[data-tier="ultra"]'))
  assert.ok(active.classList.contains("account-tier-active"))
  assert.ok(!backup.classList.contains("account-tier-active"))
  assert.ok(backup.querySelector('.account-tier-compact[data-tier="pro"]'))
  const [fallback] = render([{ ...accounts[0], antigravity: { ...accounts[0].antigravity, tierName: "unknown" }, snapshot: { planType: "PRO_200" } }])
  assert.equal(fallback.querySelector('[title="PRO_200"]')?.textContent, "PRO 200")
  assert.ok(!fallback.classList.contains("account-tier-active"))
  assert.match(active.className, /border-primary\/40 bg-muted\/65 dark:bg-card\/85/)
  assert.match(backup.className, /border-border\/60/)
  assert.match(render(accounts.slice(1))[0].className, /border-border\/60/)

  const items = ["Free", "Plus", "Team", "Pro", "Pro 200", "API", "PAYG", "unknown"].map((planType, index) => ({
    providerId: String(index), kind: "rate-limits", snapshot: { planType, isActive: true }, isActive: false,
  }))
  document.body.innerHTML = renderToStaticMarkup(createElement(QuotaDetails, {
    quota: { items: [...items, { providerId: "wallet", kind: "balance", snapshot: { planType: "Ultra", remaining: 42 } }], deadlines: new Map() },
  }))
  assert.deepEqual([...document.querySelectorAll(".account-tier")].map(tag => tag.textContent), ["Free", "Plus", "Team", "Pro", "PRO 200"])
  assert.equal(document.querySelector(".account-tier-active"), null)
  for (const name of ["API", "PAYG", "余额"]) assert.ok(document.querySelector(`span[title="${name}"]`))
  assert.equal(document.querySelector('span[title="unknown"]'), null)
})

test("浮层过滤后稳定置顶各源生效账号，顶层 false 优先于旧快照", () => {
  const codex = { providerId: "codex", kind: "rate-limits", snapshot: { isActive: true } }
  const items = [
    { ...codex, accountId: "backup", isActive: false },
    { ...codex, accountId: "hidden", loggedIn: false },
    { ...codex, accountId: "main" },
    { ...codex, accountId: "other", isActive: false },
    { providerId: "agy", kind: "antigravity", accountId: "ultra", antigravity: { loggedIn: true, isActive: true } },
  ]
  assert.deepEqual(activeFirstQuotaItems(items).map(item => item.accountId), ["main", "ultra", "backup", "other"])
  assert.equal(items[0].accountId, "backup")
})

test("各账号只显示真实权益，按提供方区分 Pro 档并保留原名", () => {
  const agy = { kind: "antigravity", providerId: "agy", antigravity: { version: "1.2" } }
  assert.equal(resolveQuotaEntitlementBadge(agy), null)
  assert.equal(resolveQuotaEntitlementBadge({ ...agy, snapshot: { planType: "pro" } })?.tone, "tiered")
  assert.deepEqual(resolveQuotaEntitlementBadge({ ...agy, antigravity: { tierName: "Google AI Ultra" }, snapshot: { planType: "pro" } }),
    { label: "Ultra", fullLabel: "Google AI Ultra", tone: "flagship", i18nIgnore: true })
  for (const [providerId, planType, label, tone] of [
    ["codex", "ChatGPT Pro", "Pro", "flagship"], ["codex", "plus", "Plus", "tiered"],
    ["claude-code", "Claude Pro", "Pro", "tiered"], ["claude-code", "max_20x", "Max 20x", "flagship"],
    ["codex", "team", "Team", "org"], ["codex", "Free Tier", "Free", "neutral"],
  ]) {
    const badge = resolveQuotaEntitlementBadge({ providerId, kind: "rate-limits", snapshot: { planType } })
    assert.deepEqual([badge?.label, badge?.tone, badge?.fullLabel], [label, tone, planType])
  }
  assert.equal(resolveQuotaEntitlementBadge({ providerId: "claude-code", kind: "rate-limits" }), null)
  assert.equal(resolveQuotaEntitlementBadge({ providerId: "pay", kind: "balance" }, true)?.label, "Balance")
  assert.equal(resolveAntigravityBucketLabel({ name: "Weekly Limit (Claude)" }), "周额度")
  assert.equal(resolveAntigravityBucketLabel({ window: "weekly" }, true), "Weekly")
  assert.equal(resolveAntigravityBucketLabel({ name: "Five Hour Limit (Gemini)" }), "5h")
})

test("buildVisibleQuotaItems 过滤 unsupported、未登录及无限额度项并按 providerId:accountId 去重", () => {
  const items: QuotaSummaryItem[] = [
    {
      providerId: "codex-1",
      providerName: "Codex 官方",
      providerType: "codex",
      kind: "unsupported",
    },
    {
      providerId: "newapi-1",
      providerName: "NewAPI",
      providerType: "openai-compatible",
      kind: "balance",
      snapshot: { unlimited: true },
    },
    {
      providerId: "agy-1",
      providerName: "Antigravity CLI",
      providerType: "antigravity",
      kind: "antigravity",
      accountId: "acct-unauth",
      accountLabel: "未登录号",
      loggedIn: false,
      antigravity: {
        installed: true,
        loggedIn: false,
        note: "尚未完成 Google 授权登录",
      },
    },
    {
      providerId: "agy-1",
      providerName: "Antigravity CLI",
      providerType: "antigravity",
      kind: "antigravity",
      accountId: "default",
      accountLabel: "小白Ultra",
      isActive: true,
      loggedIn: true,
      antigravity: {
        installed: true,
        loggedIn: true,
        tierName: "Google AI Pro",
        groups: [{ name: "Gemini Models", buckets: [{ window: "5h", remainingPercent: 99 }] }],
      },
    },
    // 同一 providerId + accountId 重复项应被去重
    {
      providerId: "agy-1",
      providerName: "Antigravity CLI",
      providerType: "antigravity",
      kind: "antigravity",
      accountId: "default",
      accountLabel: "小白Ultra",
      isActive: true,
      loggedIn: true,
      antigravity: {
        installed: true,
        loggedIn: true,
        groups: [{ name: "Gemini Models", buckets: [{ window: "5h", remainingPercent: 99 }] }],
      },
    },
    {
      providerId: "agy-1",
      providerName: "Antigravity CLI",
      providerType: "antigravity",
      kind: "antigravity",
      accountId: "acct-2",
      accountLabel: "水牛黑五pro",
      isActive: false,
      loggedIn: true,
      antigravity: {
        installed: true,
        loggedIn: true,
        tierName: "Google AI Pro",
        groups: [{ name: "Gemini Models", buckets: [{ window: "5h", remainingPercent: 85 }] }],
      },
    },
  ]

  const visible = buildVisibleQuotaItems(items)
  assert.equal(visible.length, 2)
  assert.equal(getQuotaItemKey(visible[0]!), "agy-1:default")
  assert.equal(getQuotaItemKey(visible[1]!), "agy-1:acct-2")

  const firstDisplay = resolveQuotaAccountDisplay(visible[0]!, visible.length)
  assert.equal(firstDisplay.accountLabel, "小白Ultra")
  assert.equal(firstDisplay.isActive, true)

  const secondDisplay = resolveQuotaAccountDisplay(visible[1]!, visible.length)
  assert.equal(secondDisplay.accountLabel, "水牛黑五pro")
  assert.equal(secondDisplay.isActive, false)
})

test("buildVisibleQuotaItems 隐藏无额度且未确认登录的旧版 antigravity 占位项", () => {
  const visible = buildVisibleQuotaItems([
    {
      providerId: "agy-legacy",
      providerName: "Antigravity CLI",
      providerType: "antigravity",
      kind: "antigravity",
      antigravity: {
        installed: true,
        note: "暂未获取到 Antigravity 实时额度",
      },
    },
  ])
  assert.equal(visible.length, 0)
})

test("buildVisibleQuotaItems 支持官方 Codex 多账号槽位按 accountId 去重并展示备注、邮箱与当前生效标识", () => {
  const items: QuotaSummaryItem[] = [
    {
      providerId: "codex-official",
      providerName: "Codex 官方",
      providerType: "codex",
      kind: "rate-limits",
      accountId: "default",
      accountLabel: "工作主号",
      isActive: true,
      loggedIn: true,
      snapshot: {
        email: "work@example.com",
        planType: "Pro",
        windows: [{ period: "primary", usedPercent: 20, windowDurationMins: 300 }],
      },
    },
    {
      providerId: "codex-official",
      providerName: "Codex 官方",
      providerType: "codex",
      kind: "rate-limits",
      accountId: "default",
      accountLabel: "重复槽位",
      isActive: true,
      loggedIn: true,
      snapshot: {
        email: "work@example.com",
        planType: "Pro",
        windows: [{ period: "primary", usedPercent: 20, windowDurationMins: 300 }],
      },
    },
    {
      providerId: "codex-official",
      providerName: "Codex 官方",
      providerType: "codex",
      kind: "rate-limits",
      accountId: "slot-2",
      accountLabel: "备用个人号",
      isActive: false,
      loggedIn: true,
      snapshot: {
        email: "personal@example.com",
        planType: "Plus",
        windows: [{ period: "primary", usedPercent: 5, windowDurationMins: 300 }],
      },
    },
    {
      providerId: "codex-official",
      providerName: "Codex 官方",
      providerType: "codex",
      kind: "rate-limits",
      accountId: "slot-unauth",
      loggedIn: false,
      snapshot: { windows: [] },
    },
  ]

  const visible = buildVisibleQuotaItems(items)
  assert.equal(visible.length, 2)
  assert.equal(getQuotaItemKey(visible[0]!), "codex-official:default")
  assert.equal(getQuotaItemKey(visible[1]!), "codex-official:slot-2")

  const first = resolveQuotaAccountDisplay(visible[0]!, { codexCount: 2 })
  assert.equal(first.accountLabel, "工作主号 · work@example.com")
  assert.equal(first.isActive, true)

  const second = resolveQuotaAccountDisplay(visible[1]!, { codexCount: 2 })
  assert.equal(second.accountLabel, "备用个人号 · personal@example.com")
  assert.equal(second.isActive, false)
})

test("getQuotaCacheState 正确提取 checkedAt、stale 与 refreshing 状态", () => {
  const nowIso = new Date().toISOString()
  const agyState = getQuotaCacheState({
    providerId: "agy-1",
    providerType: "antigravity",
    kind: "antigravity",
    antigravity: {
      installed: true,
      loggedIn: true,
      checkedAt: nowIso,
      stale: true,
      refreshing: true,
      groups: [],
    },
  })
  assert.equal(agyState.checkedAt, nowIso)
  assert.equal(agyState.stale, true)
  assert.equal(agyState.refreshing, true)
  assert.equal(formatQuotaCheckedAgo(agyState.checkedAt), "刚刚")

  const topLevelState = getQuotaCacheState({
    providerId: "agy-2",
    providerType: "antigravity",
    kind: "antigravity",
    checkedAt: "2026-12-06T00:00:00.000Z",
    stale: false,
    refreshing: false,
  })
  assert.equal(topLevelState.checkedAt, "2026-12-06T00:00:00.000Z")
  assert.equal(topLevelState.stale, false)
  assert.equal(topLevelState.refreshing, false)
})

test("matchCodexQuotaSummaryItem 精确匹配多账号槽位并兼容 default/空 accountId", () => {
  const items: QuotaSummaryItem[] = [
    {
      providerId: "codex-official",
      kind: "rate-limits",
      resetCreditsAvailable: 2,
      snapshot: {
        email: "main@example.com",
        windows: [
          { period: "primary", usedPercent: 32, windowDurationMins: 300 },
          { period: "secondary", usedPercent: 18, windowDurationMins: 10080 },
        ],
      },
    },
    {
      providerId: "codex-official",
      kind: "rate-limits",
      accountId: "slot-2",
      snapshot: {
        email: "alt@example.com",
        resetCreditsAvailable: 0,
        windows: [{ period: "primary", usedPercent: 5, windowDurationMins: 300 }],
      },
    },
  ]

  const matchedDefault = matchCodexQuotaSummaryItem(items, "codex-official", {
    id: "default",
    isDefault: true,
  })
  assert.equal(matchedDefault?.snapshot?.email, "main@example.com")
  assert.equal(resolveCodexResetCreditsAvailable(matchedDefault), 2)

  const matchedSlot2 = matchCodexQuotaSummaryItem(items, "codex-official", {
    id: "slot-2",
    isDefault: false,
  })
  assert.equal(matchedSlot2?.snapshot?.email, "alt@example.com")
  assert.equal(resolveCodexResetCreditsAvailable(matchedSlot2), 0)

  const unmatched = matchCodexQuotaSummaryItem(items, "codex-official", {
    id: "slot-3",
    isDefault: false,
  })
  assert.equal(unmatched, undefined)

  assert.equal(resolveRateLimitWindowLabel({ period: "primary", windowDurationMins: 300 }), "5h")
  assert.equal(resolveRateLimitWindowLabel({ period: "secondary", windowDurationMins: 10080 }), "周额度")
  assert.equal(
    resolveRateLimitWindowLabel({ period: "secondary", windowDurationMins: 10080 }, true),
    "Weekly"
  )
  assert.equal(
    resolveRateLimitWindowLabel({ period: "secondary", windowDurationMins: 10080, name: "Opus" }, false, "claude-code"),
    "周额度 · Opus"
  )
  assert.equal(
    resolveRateLimitWindowLabel({ period: "secondary", windowDurationMins: 10080, name: "Opus" }, true, "claude-code"),
    "Weekly · Opus"
  )
  assert.equal(
    resolveRateLimitWindowLabel({ period: "secondary", windowDurationMins: 10080, name: "   " }, false, "claude-code"),
    "周额度"
  )
  assert.equal(
    resolveRateLimitWindowLabel({ period: "secondary", windowDurationMins: 10080, name: "Opus" }, false, "codex"),
    "周额度"
  )
  assert.equal(
    resolveRateLimitWindowLabel({ period: "secondary", windowDurationMins: 10080, name: "Opus" }, true, "codex"),
    "Weekly"
  )
})

function quotaFixture(nodeSignal?: AbortSignal) {
  const calls: Array<{
    refresh: boolean
    signal: AbortSignal
    cursor?: QuotaSummaryCursor
    target?: QuotaTarget
    resolve: (response: QuotaSummaryResponse) => void
    reject: (error: unknown) => void
  }> = []
  const controller = createQuotaController(
    (refresh, signal, cursor, target) =>
      new Promise((resolve, reject) =>
        calls.push({ refresh, signal, cursor, target, resolve, reject })
      ),
    nodeSignal
  )
  return { controller, calls, rows: () => controller.getSnapshot().items! }
}

function slot(id: number, used?: number): QuotaSummaryItem {
  return {
    providerId: "codex",
    accountId: String(id),
    kind: "rate-limits",
    refreshing: used === undefined,
    snapshot: { windows: used === undefined ? [] : [{ usedPercent: used }] },
  }
}

const batch = (
  revision: number,
  items: QuotaSummaryItem[],
  pending = true,
  batchId = "full"
) => ({ revision, items, pending, batchId, supportsAccountRefresh: true })

for (const count of [5, 10]) {
  test(
    count + " 账号首个结果立即提交，乱序回包保持原顺序，同版本心跳直接续接",
    async () => {
      const { controller, calls, rows } = quotaFixture()
      controller.start(true)
      const pending = Array.from({ length: count }, (_, i) => slot(i + 1))
      calls[0]!.resolve(batch(0, pending))
      await Promise.resolve()
      assert.deepEqual(calls[1]?.cursor, { batchId: "full", revision: 0 })
      assert.equal(calls[1]?.refresh, false)
      calls[1]!.resolve(batch(0, pending))
      await Promise.resolve()
      pending[2] = slot(3, 13)
      calls[2]!.resolve(batch(1, [...pending].reverse()))
      await Promise.resolve()
      assert.equal(rows()[2]?.snapshot?.windows?.[0]?.usedPercent, 13)
      assert.equal(rows().filter((item) => item.refreshing).length, count - 1)
      assert.equal(calls[3]?.cursor?.revision, 1)
      controller.stop()
      assert.equal(calls[3]?.signal.aborted, true)
      calls[3]!.resolve(batch(2, [], false))
      await Promise.resolve()
      assert.equal(rows().length, count)
    }
  )
}

test("单号只查 5 号，重复点击合并，空首帧接续，旧全量不能覆盖新结果", async () => {
  const { controller, calls, rows } = quotaFixture()
  controller.start()
  const initial = [slot(1), slot(2), slot(3), slot(4), slot(5, 15)]
  calls[0]!.resolve(batch(1, initial))
  await Promise.resolve()
  controller.refreshAccount(initial[4]!)
  controller.refreshAccount(initial[4]!)
  assert.equal(calls.length, 3)
  assert.deepEqual(calls[2]?.target, { providerId: "codex", accountId: "5" })
  assert.equal(calls[2]?.refresh, true)
  calls[2]!.resolve(batch(0, [], true, "one"))
  await Promise.resolve()
  assert.deepEqual(calls[3]?.target, calls[2]?.target)
  assert.equal(calls[3]?.refresh, false)
  assert.equal(rows()[4]?.snapshot?.windows?.[0]?.usedPercent, 15)
  calls[3]!.resolve(batch(1, [slot(5, 66)], false, "one"))
  await Promise.resolve()
  calls[1]!.resolve(
    batch(
      2,
      initial.map((_, i) => slot(i + 1, 20)),
      false
    )
  )
  await Promise.resolve()
  assert.deepEqual(
    rows().map((item) => item.snapshot?.windows?.[0]?.usedPercent),
    [20, 20, 20, 20, 66]
  )
})

test("失败保留旧窗口，倒计时内不重试，重开后拒绝迟到单行，旧网关不请求单号", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 })
  const { controller, calls, rows } = quotaFixture()
  controller.start()
  calls[0]!.resolve(batch(0, [slot(5, 15)], false))
  await Promise.resolve()
  controller.refreshAccount(rows()[0]!)
  calls[1]!.resolve(
    batch(
      1,
      [{ ...slot(5), refreshing: false, error: "failed", retryAfterMs: 1000 }],
      false,
      "one"
    )
  )
  await Promise.resolve()
  assert.equal(rows()[0]?.error, "failed")
  assert.equal(rows()[0]?.snapshot?.windows?.[0]?.usedPercent, 15)
  controller.refreshAccount(rows()[0]!)
  assert.equal(calls.length, 2)
  t.mock.timers.tick(1000)
  controller.refreshAccount(rows()[0]!)
  controller.stop()
  assert.equal(calls[2]?.signal.aborted, true)
  controller.start()
  calls[3]!.resolve({ items: [slot(5, 42)] })
  calls[2]!.resolve(batch(2, [slot(5, 1)], false, "one"))
  await Promise.resolve()
  controller.refreshAccount(rows()[0]!)
  assert.equal(calls.length, 4)
  assert.equal(rows()[0]?.snapshot?.windows?.[0]?.usedPercent, 42)
})

test("连接中断只重试原游标三次，旧网关条目刷新有限补拉", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const { controller, calls } = quotaFixture()
  controller.start(true)
  calls[0]!.resolve(batch(3, [slot(1)]))
  await Promise.resolve()
  for (let i = 1; i <= 4; i++) {
    assert.deepEqual(calls[i]?.cursor, { batchId: "full", revision: 3 })
    assert.equal(calls[i]?.refresh, false)
    calls[i]!.reject(new Error("network"))
    await Promise.resolve()
    t.mock.timers.tick(10000)
  }
  assert.equal(calls.length, 5)
  assert.equal(controller.getSnapshot().error, "network")
  controller.load(true)
  for (let i = 5; i <= 13; i++) {
    assert.equal(calls[i]?.refresh, i === 5)
    calls[i]!.resolve({ items: [slot(1)] })
    await Promise.resolve()
    t.mock.timers.tick(10000)
  }
  assert.equal(calls.length, 14)
  assert.equal(controller.getSnapshot().loading, false)
})

test("切换节点同时取消全量与两条独立请求，迟到回包不再渲染", async () => {
  const node = new AbortController()
  const { controller, calls, rows } = quotaFixture(node.signal)
  controller.start()
  calls[0]!.resolve(batch(0, [slot(1), slot(2, 22), slot(5, 15)]))
  await Promise.resolve()
  controller.refreshAccount(rows()[1]!)
  controller.refreshAccount(rows()[2]!)
  assert.deepEqual(calls.slice(2).map(call => call.target?.accountId), ["2", "5"])
  const before = controller.getSnapshot()
  node.abort()
  for (const call of calls.slice(1)) {
    assert.equal(call.signal.aborted, true)
    call.resolve(batch(1, [slot(2, 1)], false))
  }
  await Promise.resolve()
  assert.equal(controller.getSnapshot(), before)
  controller.load(true)
  assert.equal(calls.length, 4)
})

test("明细渲染 Claude 5h 与周额度剩余比例、重置时间、Pro 徽章及模型周窗口标签", async (ctx) => {
  const server = await createServer({
    configFile: false,
    plugins: [react()],
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  GlobalRegistrator.register()
  ctx.after(async () => {
    await server.close()
    await GlobalRegistrator.unregister()
  })
  const { QuotaDetails } = await server.ssrLoadModule("/src/components/quota-details.tsx")
  const nowSec = Math.floor(Date.now() / 1000)
  const claudeItem: QuotaSummaryItem = {
    providerId: "claude-main",
    providerName: "Claude Code",
    providerType: "claude-code",
    kind: "rate-limits",
    accountId: "default",
    isActive: true,
    loggedIn: true,
    checkedAt: new Date().toISOString(),
    snapshot: {
      planType: "pro",
      email: "pro@example.com",
      isActive: true,
      windows: [
        { period: "primary", windowDurationMins: 300, usedPercent: 9, resetsAt: nowSec + 7500 },
        { period: "secondary", windowDurationMins: 10080, usedPercent: 64, resetsAt: nowSec + 86400 * 2 },
        { period: "secondary", windowDurationMins: 10080, name: "Opus", usedPercent: 25, resetsAt: nowSec + 86400 * 3 },
      ],
    },
  }
  document.body.innerHTML = renderToStaticMarkup(
    createElement(QuotaDetails, {
      quota: { items: [claudeItem], deadlines: new Map(), loading: false, starting: false, error: "", load: () => {}, refreshAccount: () => {} },
    })
  )
  const card = document.querySelector('[data-quota-provider="claude-main"]')!
  assert.ok(card)
  assert.equal(card.querySelector('[title="pro"]')?.textContent, "Pro")
  assert.ok(card.querySelector('.account-tier-compact[data-tier="pro"]'))
  assert.match(card.textContent ?? "", /pro@example\.com/)
  assert.match(card.textContent ?? "", /5h91%重置 2h 5m/)
  assert.match(card.textContent ?? "", /周额度36%重置 2d 0h/)
  assert.match(card.textContent ?? "", /周额度 · Opus75%重置 3d 0h/)
})

test("reset(providerId) 在退出、换号失败、刚刷新完换号及停用态下正确清理与重拉，并保留其他模型源", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 10_000 })
  const { controller, calls, rows } = quotaFixture()
  const claudeA: QuotaSummaryItem = {
    providerId: "claude-main",
    providerName: "Claude Code",
    providerType: "claude-code",
    kind: "rate-limits",
    accountId: "default",
    loggedIn: true,
    retryAfterMs: 30_000,
    snapshot: {
      email: "a@example.com",
      planType: "pro",
      windows: [
        { period: "primary", windowDurationMins: 300, usedPercent: 9, resetsAt: 1766295000 },
        { period: "secondary", windowDurationMins: 10080, usedPercent: 64, resetsAt: 1766494800 },
      ],
    },
  }
  const codexKeep: QuotaSummaryItem = {
    providerId: "codex-main",
    providerName: "Codex",
    providerType: "codex",
    kind: "rate-limits",
    accountId: "default",
    loggedIn: true,
    retryAfterMs: 45_000,
    snapshot: {
      email: "codex@example.com",
      planType: "plus",
      windows: [{ period: "primary", windowDurationMins: 300, usedPercent: 30 }],
    },
  }

  controller.start()
  calls[0]!.resolve(batch(1, [claudeA, codexKeep], false))
  await Promise.resolve()
  assert.equal(rows().length, 2)
  assert.ok(controller.getSnapshot().deadlines.has("claude-main:default"))
  assert.ok(controller.getSnapshot().deadlines.has("codex-main:default"))

  // 刚刷新完（远小于 5 分钟节流窗口）立即换号成 B，且 B 失败：先立即删掉 A 与倒计时，再绕过节流重拉，且 B 失败不带回 A 数据
  controller.refreshAccount(claudeA) // 倒计时内不会发请求，验证即使有进行中或刚刷新也能 reset
  controller.reset("claude-main")
  assert.deepEqual(rows().map((item) => item.providerId), ["codex-main"])
  assert.equal(controller.getSnapshot().deadlines.has("claude-main:default"), false)
  assert.equal(controller.getSnapshot().deadlines.has("codex-main:default"), true)
  assert.equal(calls.length, 2)
  assert.equal(calls[1]?.refresh, false)

  const claudeBFailed: QuotaSummaryItem = {
    providerId: "claude-main",
    providerName: "Claude Code",
    providerType: "claude-code",
    kind: "rate-limits",
    accountId: "default",
    loggedIn: true,
    error: "读取 Claude 额度失败",
    snapshot: {
      windows: [],
    },
  }
  calls[1]!.resolve(batch(1, [codexKeep, claudeBFailed], false))
  await Promise.resolve()
  const afterSwitch = rows()
  assert.equal(afterSwitch.length, 2)
  const claudeRow = afterSwitch.find((item) => item.providerId === "claude-main")!
  assert.equal(claudeRow.error, "读取 Claude 额度失败")
  assert.equal(claudeRow.snapshot?.email, undefined)
  assert.deepEqual(claudeRow.snapshot?.windows, [])
  assert.equal(afterSwitch.find((item) => item.providerId === "codex-main")?.snapshot?.windows?.[0]?.usedPercent, 30)

  // A 退出登录：立即清除条目，重新拉取期间旧请求被取消，无条目返回后保持消失且 Codex 保留
  controller.refreshAccount(claudeRow)
  assert.equal(calls.length, 3)
  controller.reset("claude-main")
  assert.equal(calls[2]?.signal.aborted, true)
  assert.deepEqual(rows().map((item) => item.providerId), ["codex-main"])
  assert.equal(calls.length, 4)
  // 旧单行迟到回包不得生效
  calls[2]!.resolve(batch(2, [claudeA], false, "one"))
  await Promise.resolve()
  assert.deepEqual(rows().map((item) => item.providerId), ["codex-main"])
  calls[3]!.resolve(batch(2, [codexKeep], false))
  await Promise.resolve()
  assert.deepEqual(rows().map((item) => item.providerId), ["codex-main"])

  // 未使用的控制器（stop 后）只清条目与倒计时，不再触发请求
  controller.stop()
  calls[3]!.resolve(batch(3, [claudeA, codexKeep], false)) // 仅保证停用前状态
  const stoppedCalls = calls.length
  const inactive = createQuotaController(
    (refresh, signal, cursor, target) =>
      new Promise((resolve, reject) =>
        calls.push({ refresh, signal, cursor, target, resolve, reject })
      )
  )
  inactive.start()
  calls[stoppedCalls]!.resolve(batch(1, [claudeA, codexKeep], false))
  await Promise.resolve()
  inactive.stop()
  const beforeReset = calls.length
  inactive.reset("claude-main")
  assert.equal(calls.length, beforeReset)
  assert.deepEqual(inactive.getSnapshot().items?.map((item) => item.providerId), ["codex-main"])
  assert.equal(inactive.getSnapshot().deadlines.has("claude-main:default"), false)
  assert.equal(inactive.getSnapshot().deadlines.has("codex-main:default"), true)
})

test("ClaudeAccountPanel 仅在取得状态后且登录态或邮箱变化时调用 resetQuotaSummary，首次读取与发起取消不触发", async (ctx) => {
  const server = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)),
    configFile: false,
    plugins: [react()],
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  GlobalRegistrator.register()
  Object.defineProperty(HTMLElement.prototype, "animate", {
    value: undefined,
    configurable: true,
  })
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)
  const { createRoot } = await import("react-dom/client")
  const { act } = await import("react")
  const host = document.createElement("div")
  document.body.appendChild(host)
  const root = createRoot(host)
  ctx.after(async () => {
    await act(async () => root.unmount())
    await server.close()
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT")
    await GlobalRegistrator.unregister()
  })

  const { platformApi } = await server.ssrLoadModule("/src/lib/platform-api.ts")
  const { useQuotaSummary, resetQuotaSummary } = await server.ssrLoadModule("/src/lib/use-quota-summary.ts")
  const { ClaudeAccountPanel } = await server.ssrLoadModule("/src/components/claude-account-panel.tsx")

  const origGetUsage = platformApi.getProviderUsageSummary
  const origGetAccount = platformApi.getClaudeAccount
  const origStartLogin = platformApi.startClaudeLogin
  const origCancelLogin = platformApi.cancelClaudeLogin
  const origLogout = platformApi.logoutClaudeAccount
  ctx.after(() => {
    platformApi.getProviderUsageSummary = origGetUsage
    platformApi.getClaudeAccount = origGetAccount
    platformApi.startClaudeLogin = origStartLogin
    platformApi.cancelClaudeLogin = origCancelLogin
    platformApi.logoutClaudeAccount = origLogout
  })

  let usageCalls = 0
  const claudeItemA: QuotaSummaryItem = {
    providerId: "claude-1",
    providerName: "Claude Code",
    providerType: "claude-code",
    kind: "rate-limits",
    accountId: "default",
    loggedIn: true,
    snapshot: { email: "a@example.com", planType: "pro", windows: [{ period: "primary", windowDurationMins: 300, usedPercent: 10 }] },
  }
  const codexItem: QuotaSummaryItem = {
    providerId: "codex-1",
    providerName: "Codex",
    providerType: "codex",
    kind: "rate-limits",
    accountId: "default",
    loggedIn: true,
    snapshot: { email: "c@example.com", windows: [{ period: "primary", windowDurationMins: 300, usedPercent: 20 }] },
  }
  let currentUsageItems: QuotaSummaryItem[] = [claudeItemA, codexItem]
  platformApi.getProviderUsageSummary = async () => {
    usageCalls += 1
    return { items: currentUsageItems, pending: false }
  }

  let currentAccountState = { installed: true, loggedIn: true, email: "a@example.com" }
  platformApi.getClaudeAccount = async () => currentAccountState
  platformApi.startClaudeLogin = async () => ({ loginId: "login-1", verificationUrl: "https://example.com/auth" })
  platformApi.cancelClaudeLogin = async () => ({ ok: true })
  platformApi.logoutClaudeAccount = async () => {
    currentAccountState = { installed: true, loggedIn: false }
    currentUsageItems = [codexItem]
    return currentAccountState
  }

  let latestQuota: { items: QuotaSummaryItem[] | null } | null = null
  function Harness({ quotaActive, showPanel }: { quotaActive: boolean; showPanel: boolean }) {
    const quota = useQuotaSummary(quotaActive)
    latestQuota = quota
    return showPanel
      ? createElement(ClaudeAccountPanel, {
          provider: { id: "claude-1", name: "Claude Code", type: "claude-code", enabled: true },
        })
      : null
  }

  // 1. 激活底栏额度读取并打开账号面板：首次读取不触发重置
  await act(async () => {
    root.render(createElement(Harness, { quotaActive: true, showPanel: true }))
    await Promise.resolve()
    await Promise.resolve()
  })
  assert.equal(usageCalls, 1)
  assert.deepEqual(latestQuota?.items?.map((item) => item.providerId), ["claude-1", "codex-1"])

  // 2. 发起登录并取消（仅 pendingLogin 变化）：不触发重置
  const clickButton = async (label: string) => {
    const btn = [...document.querySelectorAll("button")].find((el) => el.textContent?.includes(label))
    assert.ok(btn, `Missing button: ${label}`)
    await act(async () => {
      btn.click()
      await Promise.resolve()
      await Promise.resolve()
    })
  }
  await clickButton("重新登录")
  await clickButton("取消")
  assert.equal(usageCalls, 1)

  // 3. 刷新状态且邮箱从 A 变为 B：触发 resetQuotaSummary，立即删除 A 并绕过节流重拉
  currentAccountState = { installed: true, loggedIn: true, email: "b@example.com" }
  currentUsageItems = [
    {
      providerId: "claude-1",
      providerName: "Claude Code",
      providerType: "claude-code",
      kind: "rate-limits",
      accountId: "default",
      loggedIn: true,
      error: "读取失败",
      snapshot: { windows: [] },
    },
    codexItem,
  ]
  await clickButton("刷新状态")
  assert.equal(usageCalls, 2)
  const afterB = latestQuota?.items?.find((item) => item.providerId === "claude-1")
  assert.equal(afterB?.snapshot?.email, undefined)
  assert.deepEqual(afterB?.snapshot?.windows, [])
  assert.equal(latestQuota?.items?.find((item) => item.providerId === "codex-1")?.snapshot?.windows?.[0]?.usedPercent, 20)

  // 4. 退出登录：触发 resetQuotaSummary，立即删除 Claude 条目并保留 Codex
  await clickButton("退出登录")
  const confirmLogout = [...document.querySelectorAll('[data-slot="alert-dialog-content"] button, [role="alertdialog"] button')].find(
    (el) => el.textContent?.includes("退出登录")
  )
  assert.ok(confirmLogout)
  await act(async () => {
    ;(confirmLogout as HTMLButtonElement).click()
    await Promise.resolve()
    await Promise.resolve()
  })
  assert.equal(usageCalls, 3)
  assert.deepEqual(latestQuota?.items?.map((item) => item.providerId), ["codex-1"])

  // 5. 停用共享控制器后调用 resetQuotaSummary：仅清缓存条目，不再触发请求
  currentUsageItems = [
    {
      providerId: "claude-1",
      providerName: "Claude Code",
      providerType: "claude-code",
      kind: "rate-limits",
      accountId: "default",
      loggedIn: true,
      snapshot: { email: "c@example.com", windows: [{ period: "primary", windowDurationMins: 300, usedPercent: 10 }] },
    },
    codexItem,
  ]
  await act(async () => {
    root.render(createElement(Harness, { quotaActive: true, showPanel: false }))
    await Promise.resolve()
  })
  await act(async () => {
    resetQuotaSummary("claude-1")
    await Promise.resolve()
  })
  assert.equal(usageCalls, 4)
  assert.deepEqual(latestQuota?.items?.map((item) => item.providerId), ["claude-1", "codex-1"])

  await act(async () => {
    root.render(createElement(Harness, { quotaActive: false, showPanel: false }))
    await Promise.resolve()
  })
  const beforeStoppedReset = usageCalls
  await act(async () => {
    resetQuotaSummary("claude-1")
  })
  assert.equal(usageCalls, beforeStoppedReset)
  assert.deepEqual(latestQuota?.items?.map((item) => item.providerId), ["codex-1"])
})
