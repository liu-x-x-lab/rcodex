import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import {
  buildProviderOrderSnapshot,
  isProviderOrderDirty,
  mergeSnapshotWithProviders,
  orderProvidersBySnapshot,
  prependProviderIdsToSnapshot,
} from "../src/lib/provider-order-snapshot.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")
const PROVIDERS_VIEW_PATH = path.join(CONSOLE_ROOT, "src/views/providers-view.tsx")
const PROVIDER_CARD_PATH = path.join(CONSOLE_ROOT, "src/components/provider-card.tsx")
const PROVIDER_DRAWER_PATH = path.join(CONSOLE_ROOT, "src/components/provider-edit-drawer.tsx")

test("buildProviderOrderSnapshot 按 enabled 优先稳定生成冻序，同组保留原相对顺序", () => {
  const providers = [
    { id: "p1", enabled: false },
    { id: "p2", enabled: true },
    { id: "p3", enabled: false },
    { id: "p4", enabled: true },
  ]
  assert.deepEqual(buildProviderOrderSnapshot(providers), ["p2", "p4", "p1", "p3"])
})

test("启停状态变化时严格按快照顺序渲染，位置 0 偏移", () => {
  const initial = [
    { id: "p2", enabled: true },
    { id: "p4", enabled: true },
    { id: "p1", enabled: false },
    { id: "p3", enabled: false },
  ]
  const snapshot = buildProviderOrderSnapshot(initial)

  // 停用顶部 p2、启用底部 p3 后，渲染顺序仍严格锁定为 snapshot
  const mutated = [
    { id: "p2", enabled: false },
    { id: "p4", enabled: true },
    { id: "p1", enabled: false },
    { id: "p3", enabled: true },
  ]
  assert.deepEqual(
    orderProvidersBySnapshot(mutated, snapshot).map((p) => p.id),
    ["p2", "p4", "p1", "p3"]
  )
})

test("isProviderOrderDirty 仅在失步或存在灰态留驻卡时返回 true", () => {
  const ordered = [
    { id: "p1", enabled: true },
    { id: "p2", enabled: true },
    { id: "p3", enabled: false },
  ]
  assert.equal(isProviderOrderDirty(ordered, {}), false)

  // 全部停用或全部启用时，顺序本身已无失步
  assert.equal(
    isProviderOrderDirty(
      [
        { id: "p1", enabled: false },
        { id: "p3", enabled: false },
      ],
      {}
    ),
    false
  )

  // 存在停用卡在启用卡之前 → 失步
  assert.equal(
    isProviderOrderDirty(
      [
        { id: "p1", enabled: false },
        { id: "p2", enabled: true },
        { id: "p3", enabled: false },
      ],
      {}
    ),
    true
  )

  // 「已启用」Tab 下停用留驻卡 → 失步，触发「按状态重排」入口
  assert.equal(
    isProviderOrderDirty(
      [
        { id: "p1", enabled: false },
        { id: "p2", enabled: true },
      ],
      { p1: true }
    ),
    true
  )

  // 停用卡被原地重新启用后（graceRetainedIds 已移除）→ 恢复无失步
  assert.equal(
    isProviderOrderDirty(
      [
        { id: "p1", enabled: true },
        { id: "p2", enabled: true },
      ],
      {}
    ),
    false
  )
})

test("prependProviderIdsToSnapshot 与 mergeSnapshotWithProviders 正确置顶新卡并移除已删卡", () => {
  const snapshot = ["p2", "p4", "p1"]
  assert.deepEqual(prependProviderIdsToSnapshot(snapshot, ["p_new", "p2"]), [
    "p_new",
    "p2",
    "p4",
    "p1",
  ])

  const merged = mergeSnapshotWithProviders(snapshot, [
    { id: "p4", enabled: true },
    { id: "p1", enabled: false },
    { id: "p5", enabled: true },
  ])
  assert.deepEqual(merged, ["p4", "p1", "p5"])
})

test("ProvidersView / ProviderCard / ProviderEditSheet 落实方案 A 与无障碍护栏", () => {
  const viewSrc = fs.readFileSync(PROVIDERS_VIEW_PATH, "utf8")
  const cardSrc = fs.readFileSync(PROVIDER_CARD_PATH, "utf8")
  const drawerSrc = fs.readFileSync(PROVIDER_DRAWER_PATH, "utf8")

  // 不再使用实时动态重排，也不再展示区域 A 冗余灰字副标题
  assert.doesNotMatch(viewSrc, /sort\(\(a, b\) => Number\(b\.enabled\) - Number\(a\.enabled\)\)/)
  assert.doesNotMatch(viewSrc, /点击卡片查看或编辑连接、模型与扩展配置/)

  // 快照冻序、宽限留驻、乐观回滚与重排按钮
  assert.match(viewSrc, /orderSnapshotIds/)
  assert.match(viewSrc, /graceRetainedIds/)
  assert.match(viewSrc, /togglingIdsRef/)
  assert.match(viewSrc, /data-testid="providers-reorder-btn"/)
  assert.match(viewSrc, /按状态重排/)

  // 键盘无障碍：开关使用 aria-busy 而非 disabled，Tab+Space 后焦点不丢失；动效尊重 prefers-reduced-motion
  assert.match(cardSrc, /aria-busy=\{toggling \|\| undefined\}/)
  assert.doesNotMatch(cardSrc, /<Switch[\s\S]*?disabled=\{toggling\}/)
  assert.match(cardSrc, /motion-reduce:transition-none/)
  assert.match(drawerSrc, /aria-busy=\{togglingEnabled \|\| undefined\}/)
  assert.doesNotMatch(drawerSrc, /<Switch[\s\S]*?disabled=\{togglingEnabled\}/)
})
