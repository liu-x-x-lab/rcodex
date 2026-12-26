import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { buildQuotaStatusChips, getQuotaChipLevel, prioritizeQuotaChips, quotaChipProgressRemaining, quotaChipText, quotaRowLayout } from "../src/lib/quota-status-bar-model.ts"

const item = (providerId: string, remaining: number, accountId = "") => ({
  providerId,
  providerName: providerId,
  kind: "rate-limits",
  loggedIn: true,
  accountId,
  snapshot: { windows: [{ period: "5h", usedPercent: 100 - remaining }] },
}) as const

test("不同提供方独立选择生效账号，不混入备用账号的读数、过期状态或错误", () => {
  const backup = { ...item("codex", 3, "backup"), stale: true, error: "expired" }
  const active = item("codex", 82, "main")
  const [codex, agy, balance] = buildQuotaStatusChips([
    backup, { ...active, snapshot: { ...active.snapshot, isActive: true } },
    ...[4, 76].map((remainingPercent, index) => ({
      kind: "antigravity", providerId: "agy", accountId: String(index),
      antigravity: { isActive: index === 1, groups: [{ name: "Gemini Models", buckets: [{ window: "weekly", remainingPercent }] }] },
    })),
    ...[1, 22].map((remaining, index) => ({
      kind: "balance", providerId: "pay", accountId: String(index), isActive: index === 1, snapshot: { remaining },
    })),
  ])
  assert.deepEqual([codex.count, codex.variant, codex.stale, codex.error], [2, "active", false, undefined])
  assert.deepEqual(quotaChipMiniBars(codex), [82, 82, 82])
  assert.deepEqual([codex, agy, balance].map(chip => quotaChipText(chip, "detailed")), ["82%", "76%", "$22.00"])
  const [failed] = buildQuotaStatusChips([backup, { ...active, isActive: true, snapshot: undefined, error: "offline" }])
  assert.equal(quotaChipText(failed, "minimal"), "额度暂不可用")
  assert.equal(failed.error, "offline")
})

test("未标记生效账号时，同一模型源多账号归并并取最紧缺额度", () => {
  const chips = buildQuotaStatusChips([item("codex", 72, "main"), item("codex", 8, "backup")])
  assert.equal(chips.length, 1)
  assert.equal(chips[0]?.count, 2)
  assert.equal(chips[0]?.remaining, 8)
  assert.equal(chips[0]?.variant, "danger")
  assert.equal(quotaChipText(chips[0]!, "minimal"), "8%")
  assert.equal(quotaChipText(chips[0]!, "compact"), "8%")
})

test("折叠优先保留 danger、warning，再保留原顺序", () => {
  const chips = buildQuotaStatusChips([item("normal", 90), item("warning", 20), item("danger", 5), item("other", 80)])
  const result = prioritizeQuotaChips(chips, 2)
  assert.deepEqual(result.visible.map((chip) => chip.providerId), ["warning", "danger"])
  assert.deepEqual(result.hidden.map((chip) => chip.providerId), ["normal", "other"])
})

test("折叠优先级完整遵循 danger > warning > active > normal", () => {
  const chips = buildQuotaStatusChips([
    { ...item("normal", 80) },
    { ...item("active", 80), isActive: true },
    { ...item("warning", 20) },
    { ...item("danger", 5) },
  ])
  assert.deepEqual(prioritizeQuotaChips(chips, 2).visible.map((chip) => chip.providerId), ["warning", "danger"])
  assert.deepEqual(prioritizeQuotaChips(chips, 4).visible.map((chip) => chip.providerId), ["normal", "active", "warning", "danger"])
})

import { createQuotaController } from "../src/lib/quota-controller.ts"
import { quotaChipMiniBars } from "../src/lib/quota-status-bar-model.ts"

test("宽度折叠固定为 L1/L2/L3，并为 L1 提供三段迷你进度条", () => {
  assert.equal(getQuotaChipLevel(800), "detailed")
  assert.equal(getQuotaChipLevel(400), "compact")
  assert.equal(getQuotaChipLevel(200), "minimal")
  const chip = buildQuotaStatusChips([{
    ...item("codex", 60),
    snapshot: { windows: [{ period: "5h", usedPercent: 40 }, { period: "week", usedPercent: 70 }] },
  }])[0]!
  assert.equal(quotaChipMiniBars(chip).length, 3)
})

test("最多保留两个最紧缺窗口并携带重置时间", () => {
  const chips = buildQuotaStatusChips([{
    ...item("codex", 42),
    snapshot: {
      windows: [
        { period: "5h", usedPercent: 58, resetsAt: Date.now() + 2 * 60 * 60 * 1000 + 48 * 60 * 1000 },
        { period: "week", usedPercent: 41, resetsAt: Date.now() + 4 * 24 * 60 * 60 * 1000 + 6 * 60 * 60 * 1000 },
        { period: "month", usedPercent: 10, resetsAt: Date.now() + 20 * 24 * 60 * 60 * 1000 },
      ],
    },
  }])[0]!
  assert.deepEqual(chips.windows.map((window) => window.label), ["5h", "week"])
  assert.equal(chips.windows[0]?.remaining, 42)
  assert.match(chips.resetText, /h/)
  assert.match(quotaChipText(chips, "detailed"), /42%/)
})

test("L1/L2/L3 的边界覆盖窄屏和宽屏", () => {
  assert.equal(getQuotaChipLevel(519), "compact")
  assert.equal(getQuotaChipLevel(520), "detailed")
  assert.equal(getQuotaChipLevel(259), "minimal")
  assert.equal(getQuotaChipLevel(260), "compact")
})

test("六源双窗口按整行实测宽度降档，保留溢出和刷新，回宽时恢复", () => {
  const chips = buildQuotaStatusChips(Array.from({ length: 6 }, (_, index) => ({
    ...item(`source${index}`, 42),
    snapshot: { windows: [{ period: "5h", usedPercent: 58 }, { period: "week", usedPercent: 41 }] },
  })))
  const sizes = { detailed: 209, compact: 132, minimal: 57 }
  let layout = quotaRowLayout(0)
  for (const [viewport, plugins, expected] of [
    [1440, 0, 4], [820, 0, 3], [560, 0, 3], [390, 0, 2], [320, 0, 2],
    [320, 120, 1], [1440, 0, 4],
  ] as const) {
    const available = viewport - 28 - plugins
    layout = quotaRowLayout(available, layout)
    for (let pass = 0; pass < 5; pass++) {
      const { visible, hidden } = prioritizeQuotaChips(chips, layout.max)
      const required = visible.length * (sizes[layout.level] + 4) + 28 + 4 + 20
      if (required <= available) {
        assert.equal(hidden.length, 6 - expected)
        break
      }
      layout = quotaRowLayout(available, layout, required)
    }
    assert.equal(layout.max, expected)
  }
  assert.equal(quotaRowLayout(300, quotaRowLayout(300), 300).level, "compact")
  assert.equal(quotaRowLayout(300, quotaRowLayout(300), 300.1).level, "minimal")
})

test("balance、嵌套错误与 stale 归并为中性单源告警", () => {
  const chips = buildQuotaStatusChips([
    { providerId: "balance", providerName: "余额源", kind: "balance", loggedIn: true, snapshot: { remaining: 12, limit: 100, unit: "USD" } },
    { providerId: "broken", providerName: "故障源", kind: "rate-limits", loggedIn: true, snapshot: { error: "snapshot failed" }, stale: true },
  ])
  assert.equal(chips[0]?.balance, "$12.00")
  assert.equal(chips[0]?.remaining, 12)
  assert.equal(chips[1]?.variant, "normal")
  assert.equal(chips[1]?.stale, true)
  assert.equal(chips[1]?.error, "snapshot failed")
})

test("无上限余额源在三档芯片均保留金额且不伪造进度值", () => {
  const chip = buildQuotaStatusChips([{
    providerId: "balance-only",
    providerName: "余额源",
    kind: "balance",
    loggedIn: true,
    snapshot: { remaining: 12, unit: "USD" },
  }])[0]!
  assert.equal(chip.remaining, undefined)
  assert.equal(chip.windows.length, 0)
  assert.equal(chip.balance, "$12.00")
  assert.equal(quotaChipText(chip, "detailed"), "$12.00")
  assert.equal(quotaChipText(chip, "compact"), "$12.00")
  assert.equal(quotaChipText(chip, "minimal"), "$12.00")
})

test("共享 controller 成功后五分钟内节流，失败不锁死下一次补刷", async () => {
  let reads = 0
  const success = createQuotaController(async () => {
    reads += 1
    return { items: [], pending: false }
  })
  success.start()
  await new Promise((resolve) => setTimeout(resolve, 0))
  success.load(false)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(reads, 1)
  success.stop()

  let failures = 0
  const failure = createQuotaController(async () => {
    failures += 1
    throw new Error("offline")
  })
  failure.start()
  await new Promise((resolve) => setTimeout(resolve, 0))
  failure.load(false)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(failures, 2)
  failure.stop()
})

test("状态栏仅进度填充使用预警色，极简、折叠和不可用状态保持中性", () => {
  const source = readFileSync(new URL("../src/components/quota-status-bar.tsx", import.meta.url), "utf8")
  const fill = source.match(/<span\s+className=\{[^>]+?style=\{\{ width: `\$\{barRemaining\}%` \}\}\s*\/>/)?.[0]
  assert.ok(fill)
  assert.match(fill, /"danger" \? "bg-destructive"/)
  assert.match(fill, /"warning" \? "bg-warning"/)
  assert.doesNotMatch(source.replace(fill, ""), /(?:bg|text|border)-(?:destructive|warning)|visible\.hidden\.some/)
  assert.match(source, /level !== "minimal" && barRemaining !== undefined/)
  assert.match(source, /bg-muted-foreground\/15/)
})

test("Gemini 状态栏仅使用 Gemini 分组，保留详情原始数据", () => {
  const groups = [
    { name: "Claude Code", buckets: [{ window: "5h", remainingPercent: 3 }, { window: "weekly", remainingPercent: 9 }] },
    { name: "GEMINI Models", buckets: [{ window: "5h", remainingPercent: 81 }, { window: "weekly", remainingPercent: 96 }] },
  ]
  const agy = { kind: "antigravity", providerId: "agy", isActive: true, antigravity: { groups } }
  const [chip] = buildQuotaStatusChips([agy])
  assert.equal(chip.remaining, 81)
  assert.equal(chip.variant, "active")
  assert.deepEqual(chip.windows.map(w => w.remaining), [81, 96])
  assert.deepEqual((["detailed", "compact", "minimal"] as const).map(level => quotaChipText(chip, level)), ["81% · 96%", "81%", "81%"])
  assert.equal(chip.items[0].antigravity.groups.length, 2)
  assert.equal(groups[0].name, "Claude Code")
})

test("Gemini 状态栏进度条优先使用周额度", () => {
  const [chip] = buildQuotaStatusChips([{
    kind: "antigravity",
    providerId: "agy",
    isActive: true,
    antigravity: {
      groups: [{
        name: "Gemini Models",
        buckets: [
          { window: "5h", remainingPercent: 100 },
          { window: "weekly", remainingPercent: 87 },
        ],
      }],
    },
  }])
  assert.equal(quotaChipProgressRemaining(chip), 87)
})

test("Gemini 状态栏无周额度时回退到当前窗口", () => {
  const [chip] = buildQuotaStatusChips([{
    kind: "antigravity",
    providerId: "agy",
    isActive: true,
    antigravity: {
      groups: [{ name: "Gemini Models", buckets: [{ window: "5h", remainingPercent: 100 }] }],
    },
  }])
  assert.equal(quotaChipProgressRemaining(chip), 100)
})

test("Gemini 5h 窗口优先于 weekly，即使 5h 额度更充足", () => {
  const [chip] = buildQuotaStatusChips([{
    kind: "antigravity",
    providerId: "agy",
    isActive: true,
    antigravity: {
      groups: [{
        name: "Gemini Models",
        buckets: [
          { window: "weekly", remainingPercent: 92 },
          { window: "5h", remainingPercent: 100 },
        ],
      }],
    },
  }])
  assert.deepEqual(chip.windows.map((window) => window.label), ["5h", "周额度"])
  assert.deepEqual(chip.windows.map((window) => window.remaining), [100, 92])
  assert.equal(quotaChipText(chip, "compact"), "100%")
})

test("生效账号缺少 Gemini 读数时不借用 Claude、未知分组、通用快照或备用账号", () => {
  const active = { ...item("agy", 4), kind: "antigravity", isActive: true, antigravity: {
    groups: ["Claude Code", "Other", ""].map(name => ({ name, buckets: [{ remainingPercent: 3 }] })),
  } }
  const backup = { kind: "antigravity", providerId: "agy", accountId: "backup",
    antigravity: { groups: [{ name: "Gemini", buckets: [{ remainingPercent: 75 }] }] } }
  const [chip, claude] = buildQuotaStatusChips([active, backup, item("claude", 31)])
  assert.equal(chip.remaining, undefined)
  assert.deepEqual(chip.windows, [])
  assert.equal(chip.variant, "normal")
  assert.equal(quotaChipText(chip, "detailed"), "--%")
  assert.equal(claude.remaining, 31)
})

test("StatusBarUsageArea 移除 layout 自依赖并通过 rAF 合并与单帧步数上限防临界死循环", () => {
  const src = readFileSync(new URL("../src/components/quota-status-bar.tsx", import.meta.url), "utf8")
  assert.match(src, /const layoutRef = React\.useRef\(layout\)/)
  assert.match(src, /const MAX_QUOTA_LAYOUT_STEPS_PER_FRAME = 2/)
  assert.match(src, /typeof ResizeObserver !== "function"/)
  assert.match(src, /window\.requestAnimationFrame\(/)
  assert.match(src, /new ResizeObserver\(scheduleMeasure\)/)
  assert.match(src, /\}, \[enabled, chips\]\)/)
  assert.doesNotMatch(src, /\}, \[enabled, chips, layout\]\)/)
})

test("群聊顶栏与底部状态栏已移除快捷模型调度入口", () => {
  const statusBarSrc = readFileSync(new URL("../src/components/quota-status-bar.tsx", import.meta.url), "utf8")
  const botGroupsSrc = readFileSync(new URL("../src/views/botgroups-view.tsx", import.meta.url), "utf8")
  assert.doesNotMatch(statusBarSrc, /ModelGroupQuickPopover/)
  assert.doesNotMatch(botGroupsSrc, /ModelGroupQuickPopover/)
})
