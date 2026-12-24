import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import test from "node:test"
import {
  formatShortElapsedLabel,
  formatTraceElapsedLabel,
  shouldEnableLiveTick,
} from "../src/lib/live-elapsed-helpers.ts"
import {
  HOT_KEEP_ALIVE_VIEWS,
  MAX_HOT_KEEP_ALIVE_VIEWS,
  isHotKeepAliveView,
  shouldKeepViewMounted,
  updateHotViewLru,
} from "../src/lib/console-view-lifecycle.ts"
import {
  MAX_SESSION_EVENT_PAGES,
  TAB_SNAPSHOT_MAX_PAGES,
  trimEventPagesForTabSnapshot,
} from "../src/lib/session-event-merge.ts"
import {
  BOTGROUP_FEED_CACHE_MAX_GROUPS,
  BOTGROUP_FEED_CACHE_MAX_MESSAGES_PER_GROUP,
  BotGroupFeedCache,
} from "../src/lib/botgroup-feed-cache.ts"
import { MAX_DRAWER_ALIVE_IFRAMES } from "../src/lib/plugin-slot-helpers.ts"
import {
  E2EE_FEED_DISCONNECTED_POLL_MS,
  E2EE_FEED_WS_CONNECTED_POLL_MS,
  WS_CONNECTED_FALLBACK_POLL_MS,
  WS_DISCONNECTED_SUMMARY_POLL_MS,
  resolveAdaptivePollIntervalMs,
} from "../src/lib/polling-policy.ts"
import {
  isWindowActivityPaused,
  syncWindowInactiveAttribute,
} from "../src/lib/window-activity.ts"
import {
  PET_IDLE_FREEZE_MS,
  shouldFreezePetAnimation,
} from "../src/lib/plugin-pet-state.ts"
import {
  dispatchDesktopLowPower,
  installDesktopPowerBridge,
  subscribeDesktopLowPower,
} from "../src/lib/desktop-power-bridge.ts"
import {
  AUTO_FILL_VIEWPORT_MARGIN_PX,
  MAX_AUTO_FILL_PAGES_PER_SCOPE,
  VIRTUAL_ESTIMATE_MAX_PX,
  VIRTUAL_ESTIMATE_MIN_PX,
  VIRTUAL_TOP_SPACER_GUARD_PX,
  VIRTUAL_WINDOW_OVERSCAN,
  VIRTUAL_WINDOW_THRESHOLD,
  canAutoFillViewportHistory,
  computeAdaptiveEstimatedHeight,
  computePrefixOffsets,
  computePrependScrollDelta,
  computeVirtualWindow,
  detectPrependShift,
  estimateScrollTopForIndex,
} from "../src/lib/virtual-message-window.ts"
import {
  CODE_BLOCK_COLLAPSE_LINE_THRESHOLD,
  countCodeBlockLines,
  shouldCollapseCodeBlock,
} from "../src/lib/markdown-code-collapse.ts"

const SRC_ROOT = resolve(import.meta.dirname, "../src")

function readSrc(relPath: string): string {
  return readFileSync(resolve(SRC_ROOT, relPath), "utf8")
}

test("OPT-01: LiveElapsed helpers 仅在 running 且页面可见时允许每秒定时刷新", () => {
  assert.equal(shouldEnableLiveTick(true, false), true)
  assert.equal(shouldEnableLiveTick(true, true), false)
  assert.equal(shouldEnableLiveTick(false, false), false)
  assert.equal(shouldEnableLiveTick(false, true), false)

  const startedAt = "2026-12-16T10:00:00.000Z"
  assert.equal(formatShortElapsedLabel(startedAt, Date.parse("2026-12-16T10:00:12.000Z")), "12 秒")
  assert.equal(formatShortElapsedLabel(startedAt, Date.parse("2026-12-16T10:01:05.000Z")), "1 分 5 秒")
  assert.equal(
    formatTraceElapsedLabel(startedAt, "2026-12-16T10:01:30.000Z", false, Date.parse("2026-12-16T10:05:00.000Z")),
    "1m 30s"
  )
})

test("OPT-01: sessions-view 与 botgroups-view 已移除顶层 1s 全表重渲染计时状态并抽离行组件", () => {
  const sessionsView = readSrc("views/sessions-view.tsx")
  const botGroupsView = readSrc("views/botgroups-view.tsx")

  assert.equal(/\btraceNowMs\b/.test(sessionsView), false)
  assert.equal(/\bliveNowMs\b/.test(botGroupsView), false)
  assert.match(sessionsView, /<SessionTimelineRow\b/)
  assert.match(botGroupsView, /<BotGroupMessageRow\b/)

  const timelineRow = readSrc("components/session-timeline-row.tsx")
  const messageRow = readSrc("components/botgroup-message-row.tsx")
  assert.match(timelineRow, /React\.memo\(/)
  assert.match(messageRow, /React\.memo\(/)
})

test("OPT-02: 高频对话台按 LRU<=2 保活，其余管理页切走即卸载且移除空闲预加载", () => {
  assert.deepEqual([...HOT_KEEP_ALIVE_VIEWS], ["sessions", "botgroups", "taskbots"])
  assert.equal(MAX_HOT_KEEP_ALIVE_VIEWS, 2)
  assert.equal(isHotKeepAliveView("sessions"), true)
  assert.equal(isHotKeepAliveView("skills"), false)

  let lru = updateHotViewLru([], "sessions")
  assert.deepEqual(lru, ["sessions"])
  lru = updateHotViewLru(lru, "botgroups")
  assert.deepEqual(lru, ["sessions", "botgroups"])
  // 访问管理页不淘汰高频缓存，且管理页切走后不再保活
  lru = updateHotViewLru(lru, "skills")
  assert.deepEqual(lru, ["sessions", "botgroups"])
  assert.equal(shouldKeepViewMounted("skills", "skills", lru), true)
  assert.equal(shouldKeepViewMounted("skills", "sessions", lru), false)

  // 访问第三个高频台，淘汰最久未访问的 sessions
  lru = updateHotViewLru(lru, "taskbots")
  assert.deepEqual(lru, ["botgroups", "taskbots"])
  assert.equal(shouldKeepViewMounted("sessions", "taskbots", lru), false)
  assert.equal(shouldKeepViewMounted("botgroups", "taskbots", lru), true)

  const appSrc = readSrc("App.tsx")
  assert.equal(/loadBotGroupsViewModule|botGroupsPrefetchedRef/.test(appSrc), false)
  assert.match(appSrc, /shouldKeepViewMounted\(/)

  const skillQueueSrc = readSrc("lib/skill-install-queue.ts")
  assert.match(skillQueueSrc, /trackPackInstallJob/)
  assert.match(skillQueueSrc, /refreshTrackedPackJobs/)
})

test("OPT-03: 多标签事件缓存上限与写入快照裁剪至多 2 页且重算历史游标", () => {
  assert.equal(MAX_SESSION_EVENT_PAGES, 6)
  assert.equal(TAB_SNAPSHOT_MAX_PAGES, 2)

  const makePage = (id: string, firstSeq: number) => ({
    id,
    events: [
      {
        seq: firstSeq,
        type: "message",
        message: { role: "assistant", content: id, timestamp: "2026-12-16T10:00:00.000Z" },
      },
    ],
  })

  const pages = [makePage("p1", 10), makePage("p2", 20), makePage("p3", 30), makePage("p4", 40)]
  const trimmed = trimEventPagesForTabSnapshot(pages, false, null)
  assert.equal(trimmed.trimmed, true)
  assert.equal(trimmed.pages.length, 2)
  assert.deepEqual(
    trimmed.pages.map((p) => p.id),
    ["p3", "p4"]
  )
  assert.equal(trimmed.hasMore, true)
  assert.equal(trimmed.nextBefore, 30)

  const untouched = trimEventPagesForTabSnapshot(pages.slice(0, 2), false, null)
  assert.equal(untouched.trimmed, false)
  assert.equal(untouched.hasMore, false)

  const sessionsView = readSrc("views/sessions-view.tsx")
  assert.match(sessionsView, /const MAX_TAB_SNAPSHOT_CACHE = 4\b/)
  assert.match(sessionsView, /trimEventPagesForTabSnapshot\(/)
  assert.match(sessionsView, /\{!isCollapsed && \(/)
})

test("OPT-03: BotGroupFeedCache 群数与单群消息上限分别收敛为 5 与 100", () => {
  assert.equal(BOTGROUP_FEED_CACHE_MAX_GROUPS, 5)
  assert.equal(BOTGROUP_FEED_CACHE_MAX_MESSAGES_PER_GROUP, 100)

  const cache = new BotGroupFeedCache()
  for (let i = 1; i <= 6; i++) {
    cache.set(`g-${i}`, {
      groupId: `g-${i}`,
      messages: [],
      liveActivities: [],
      latestSeq: i,
      initialMaxSeq: i,
      hasMoreMessages: false,
      loadedOlderMessages: false,
      updatedAtMs: i,
    })
  }
  assert.equal(cache.get("g-1"), undefined)
  assert.ok(cache.get("g-6"))
})

test("OPT-06: 插件抽屉 iframe 最多保活 3 个，轮询随 WS 与页面可见性自适应降频暂停", () => {
  assert.equal(MAX_DRAWER_ALIVE_IFRAMES, 3)

  assert.equal(
    resolveAdaptivePollIntervalMs({
      wsConnected: true,
      hidden: true,
    }),
    null
  )
  assert.equal(
    resolveAdaptivePollIntervalMs({
      wsConnected: true,
      hidden: false,
      connectedMs: WS_CONNECTED_FALLBACK_POLL_MS,
      disconnectedMs: WS_DISCONNECTED_SUMMARY_POLL_MS,
    }),
    60_000
  )
  assert.equal(
    resolveAdaptivePollIntervalMs({
      wsConnected: false,
      hidden: false,
      connectedMs: WS_CONNECTED_FALLBACK_POLL_MS,
      disconnectedMs: WS_DISCONNECTED_SUMMARY_POLL_MS,
    }),
    10_000
  )
  assert.equal(
    resolveAdaptivePollIntervalMs({
      wsConnected: false,
      hidden: false,
      connectedMs: E2EE_FEED_WS_CONNECTED_POLL_MS,
      disconnectedMs: E2EE_FEED_DISCONNECTED_POLL_MS,
    }),
    5_000
  )

  const remoteNodesSrc = readSrc("components/remote-nodes-state.tsx")
  const botGroupsSrc = readSrc("views/botgroups-view.tsx")
  assert.match(remoteNodesSrc, /resolveAdaptivePollIntervalMs/)
  assert.match(botGroupsSrc, /resolveAdaptivePollIntervalMs/)
  assert.match(botGroupsSrc, /rtMsg\.type !== "botgroup-update"/)
})

test("OPT-05: 窗口失焦暂停装饰动画、.rc-effort-fill 采用 transform 合成动画并收敛 backdrop-blur", () => {
  assert.equal(isWindowActivityPaused({ hidden: false, focused: true }), false)
  assert.equal(isWindowActivityPaused({ hidden: true, focused: true }), true)
  assert.equal(isWindowActivityPaused({ hidden: false, focused: false }), true)

  const fakeRoot = { dataset: {} as DOMStringMap } as unknown as HTMLElement
  syncWindowInactiveAttribute(fakeRoot, true)
  assert.equal(fakeRoot.dataset.windowInactive, "1")
  syncWindowInactiveAttribute(fakeRoot, false)
  assert.equal(fakeRoot.dataset.windowInactive, undefined)

  const cssSrc = readSrc("index.css")
  assert.match(cssSrc, /@keyframes rc-effort-star-flow[\s\S]*transform:\s*translate3d\(/)
  assert.match(cssSrc, /:root\[data-window-inactive="1"\] \.rc-bot-motion-idle/)
  assert.match(cssSrc, /:root\[data-window-inactive="1"\] \.rc-bg-avatar-ring/)
  assert.match(cssSrc, /:root\[data-window-inactive="1"\] \.rc-bg-shimmer/)
  assert.match(cssSrc, /:root\[data-window-inactive="1"\] \.rc-login-orbit-spin-cw/)
  assert.match(cssSrc, /:root\[data-window-inactive="1"\] \.rc-login-radar-ring-pulse/)

  const collectBackdropFiles = (dir: string): string[] => {
    const out: string[] = []
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = resolve(dir, entry.name)
      if (entry.isDirectory()) {
        out.push(...collectBackdropFiles(full))
      } else if (/\.(?:ts|tsx|css)$/.test(entry.name)) {
        const text = readFileSync(full, "utf8")
        if (text.includes("backdrop-blur")) {
          out.push(full.slice(SRC_ROOT.length + 1))
        }
      }
    }
    return out
  }
  const blurFiles = collectBackdropFiles(SRC_ROOT)
  assert.ok(blurFiles.length <= 6, `backdrop-blur 应严格收敛至模态遮罩层，实际剩余: ${blurFiles.join(", ")}`)
})

test("OPT-05: 桌宠在失焦、sleep 或 idle 超过 60s 后冻结静帧，活跃瞬态正常播放", () => {
  assert.equal(PET_IDLE_FREEZE_MS, 60_000)
  assert.equal(
    shouldFreezePetAnimation({
      windowActive: false,
      displayState: "running",
      idleFreezeReady: false,
      reducedMotion: false,
    }),
    true
  )
  assert.equal(
    shouldFreezePetAnimation({
      windowActive: true,
      displayState: "sleep",
      idleFreezeReady: false,
      reducedMotion: false,
    }),
    true
  )
  assert.equal(
    shouldFreezePetAnimation({
      windowActive: true,
      displayState: "idle",
      idleFreezeReady: false,
      reducedMotion: false,
    }),
    false
  )
  assert.equal(
    shouldFreezePetAnimation({
      windowActive: true,
      displayState: "idle",
      idleFreezeReady: true,
      reducedMotion: false,
    }),
    true
  )
  for (const activeState of ["running", "burst", "approval", "thinking"] as const) {
    assert.equal(
      shouldFreezePetAnimation({
        windowActive: true,
        displayState: activeState,
        idleFreezeReady: true,
        reducedMotion: false,
      }),
      false
    )
  }

  const petAssetSrc = readSrc("components/plugins/use-plugin-pet-asset.ts")
  const petHostSrc = readSrc("components/plugins/plugin-floating-pet-host.tsx")
  assert.match(petAssetSrc, /export async function createStaticFrameUrl/)
  assert.match(petHostSrc, /shouldFreezePetAnimation/)
  assert.match(petHostSrc, /freezeStatic/)
})

test("OPT-07: Desktop 低功耗事件驱动 avatarBlobCache 与非当前 Tab 快照清理", () => {
  let clearedCount = 0
  let receivedReason: string | undefined
  const stopBridge = installDesktopPowerBridge({
    onClearCaches: () => {
      clearedCount += 1
    },
  })
  const stopSub = subscribeDesktopLowPower((payload) => {
    if (payload.active) receivedReason = payload.reason
  })
  try {
    dispatchDesktopLowPower({ active: false, reason: "window_resumed" })
    assert.equal(clearedCount, 0)

    dispatchDesktopLowPower({ active: true, reason: "background_idle" })
    assert.equal(clearedCount, 1)
    assert.equal(receivedReason, "background_idle")
  } finally {
    stopSub()
    stopBridge()
  }

  const appSrc = readSrc("App.tsx")
  const sessionsSrc = readSrc("views/sessions-view.tsx")
  assert.match(appSrc, /installWindowActivityTracker/)
  assert.match(appSrc, /installDesktopPowerBridge/)
  assert.match(sessionsSrc, /subscribeDesktopLowPower/)
  assert.match(sessionsSrc, /tabSnapshotCacheRef\.current\.delete\(key\)/)
})

test("OPT-04: 动态虚拟窗口阈值、Exact Flex Spacer 不变量、Prepend 补偿与离屏跳转定位", () => {
  assert.equal(VIRTUAL_WINDOW_THRESHOLD, 80)
  assert.equal(VIRTUAL_WINDOW_OVERSCAN, 8)
  assert.equal(VIRTUAL_TOP_SPACER_GUARD_PX, 160)

  const shortKeys = Array.from({ length: 80 }, (_, i) => `k-${i}`)
  const heights = new Map<string, number>()
  const shortWin = computeVirtualWindow({
    itemKeys: shortKeys,
    measuredHeights: heights,
    scrollTop: 0,
    viewportHeight: 600,
    gapPx: 20,
  })
  assert.equal(shortWin.virtualized, false)
  assert.equal(shortWin.startIndex, 0)
  assert.equal(shortWin.endIndex, 79)
  assert.equal(shortWin.topSpacerPx, 0)
  assert.equal(shortWin.bottomSpacerPx, 0)

  const longKeys = Array.from({ length: 120 }, (_, i) => `m-${i}`)
  for (let i = 0; i < longKeys.length; i += 1) {
    heights.set(longKeys[i]!, 80 + (i % 5) * 30)
  }
  const gapPx = 20
  const midWin = computeVirtualWindow({
    itemKeys: longKeys,
    measuredHeights: heights,
    scrollTop: 4200,
    viewportHeight: 700,
    gapPx,
    pinTail: true,
  })
  assert.equal(midWin.virtualized, true)
  assert.ok(midWin.startIndex > 0)
  assert.ok(midWin.endIndex < longKeys.length - 1)
  assert.ok(midWin.topSpacerPx > 0)
  assert.ok(midWin.topSpacerPx <= Math.max(0, 4200 - VIRTUAL_TOP_SPACER_GUARD_PX))
  assert.ok(midWin.bottomSpacerPx > 0)

  // 验证 Flex Spacer 与 gap 组合后的总高度零误差（0px 累积漂移）
  const { heights: exactHeights, totalHeight } = computePrefixOffsets(longKeys, heights, gapPx)
  let renderedBlock = 0
  for (let i = midWin.startIndex; i <= midWin.endIndex; i += 1) {
    renderedBlock += exactHeights[i]! + (i < midWin.endIndex ? gapPx : 0)
  }
  const recomposed =
    midWin.topSpacerPx +
    (midWin.startIndex > 0 ? gapPx : 0) +
    renderedBlock +
    (midWin.endIndex < longKeys.length - 1 ? gapPx : 0) +
    midWin.bottomSpacerPx
  assert.equal(recomposed, totalHeight)

  // 贴近底部浏览时保持末条直达（bottomSpacerPx === 0）
  const tailWin = computeVirtualWindow({
    itemKeys: longKeys,
    measuredHeights: heights,
    scrollTop: totalHeight - 700,
    viewportHeight: 700,
    gapPx,
    pinTail: true,
  })
  assert.equal(tailWin.endIndex, longKeys.length - 1)
  assert.equal(tailWin.bottomSpacerPx, 0)

  // 离屏跳转目标 key 时强制挂载目标周围窗口并可准确估算出 scrollTop
  const jumpedWin = computeVirtualWindow({
    itemKeys: longKeys,
    measuredHeights: heights,
    scrollTop: totalHeight - 700,
    viewportHeight: 700,
    gapPx,
    pinnedKey: "m-5",
  })
  assert.ok(jumpedWin.startIndex <= 5 && 5 <= jumpedWin.endIndex)
  const targetTop = estimateScrollTopForIndex(5, longKeys, heights, 700, gapPx)
  assert.ok(targetTop >= 0 && targetTop < totalHeight - 700)

  // 图片异步增高后，目标行之前的增量应等量计入离屏定位，旧测量快照保持不变。
  const expanded = new Map(heights)
  expanded.set("m-1", heights.get("m-1")! + 180)
  const before = estimateScrollTopForIndex(50, longKeys, heights, 700, gapPx)
  assert.equal(estimateScrollTopForIndex(50, longKeys, expanded, 700, gapPx), before + 180)
  assert.equal(estimateScrollTopForIndex(50, longKeys, heights, 700, gapPx), before)

  // 前插历史分页时识别精确偏移并计算滚动补偿；尾部追加不触发前插偏移
  const olderKeys = Array.from({ length: 15 }, (_, i) => `old-${i}`)
  const prepended = [...olderKeys, ...longKeys]
  assert.equal(detectPrependShift(longKeys, prepended), 15)
  assert.equal(detectPrependShift(longKeys, [...longKeys, "m-120"]), 0)
  const delta = computePrependScrollDelta(prepended, 15, heights, gapPx)
  assert.ok(delta > 15 * gapPx)
})

test("OPT-04: 超 80 行代码块默认折叠限高，Trace 折叠态不挂载步骤 DOM", () => {
  assert.equal(CODE_BLOCK_COLLAPSE_LINE_THRESHOLD, 80)
  const exact80 = `${Array.from({ length: 80 }, (_, i) => `line-${i}`).join("\n")}\n`
  const over80 = Array.from({ length: 81 }, (_, i) => `line-${i}`).join("\n")
  assert.equal(countCodeBlockLines(exact80), 80)
  assert.equal(shouldCollapseCodeBlock(exact80), false)
  assert.equal(countCodeBlockLines(over80), 81)
  assert.equal(shouldCollapseCodeBlock(over80), true)

  const markdownSrc = readSrc("components/markdown-content.tsx")
  const traceSrc = readSrc("components/session-trace-block.tsx")
  const sessionsSrc = readSrc("views/sessions-view.tsx")
  const botGroupsSrc = readSrc("views/botgroups-view.tsx")
  assert.match(markdownSrc, /CollapsibleMarkdownPre/)
  assert.match(markdownSrc, /max-h-\[360px\]/)
  assert.match(traceSrc, /\{open\s*\?\s*steps\.map\(/)
  assert.match(sessionsSrc, /useVirtualMessageWindow/)
  assert.match(botGroupsSrc, /useVirtualMessageWindow/)
  assert.match(botGroupsSrc, /scrollVirtualMessageToKeyRef\.current/)
})

test("超高视口（2400px）虚拟窗口自动左扩填满视口，避免上方出现大面积纯黑留白", () => {
  const keys = Array.from({ length: 90 }, (_, i) => `tall-${i}`)
  const heights = new Map<string, number>()
  // 模拟每条消息实测高度偏矮（如 45px 折叠态消息）
  for (const k of keys) {
    heights.set(k, 45)
  }
  const gapPx = 20
  const viewportHeight = 2400
  const { offsets, heights: exactHeights, totalHeight } = computePrefixOffsets(keys, heights, gapPx)
  const tailScrollTop = Math.max(0, totalHeight - viewportHeight)

  const win = computeVirtualWindow({
    itemKeys: keys,
    measuredHeights: heights,
    scrollTop: tailScrollTop,
    viewportHeight,
    gapPx,
    pinTail: true,
  })
  assert.equal(win.virtualized, true)
  assert.equal(win.endIndex, keys.length - 1)

  const covered = exactHeights
    .slice(win.startIndex, win.endIndex + 1)
    .reduce((sum, h, i) => sum + h + (win.startIndex + i < win.endIndex ? gapPx : 0), 0)
  assert.ok(
    covered >= viewportHeight,
    `2400px 视口渲染区间高度(${covered}px)应至少填满视口(${viewportHeight}px)`
  )
  assert.ok(win.topSpacerPx <= Math.max(0, tailScrollTop - VIRTUAL_TOP_SPACER_GUARD_PX))
  if (win.startIndex === 0) {
    assert.equal(win.topSpacerPx, 0)
  } else {
    assert.equal(win.topSpacerPx, offsets[win.startIndex]! - gapPx)
  }
})

test("回归：2200px 竖屏 + 550px 长消息 + 连续 4 次上滚 prepend 至 150 条，topSpacer 永不侵入视口且自适应估算准确", () => {
  const gapPx = 20
  const viewportHeight = 2200
  const realHeight = 550
  const measured = new Map<string, number>()

  // 初始第 1 页 30 条均实测为 550px
  let keys = Array.from({ length: 30 }, (_, i) => `seq-${120 + i}`)
  for (const k of keys) measured.set(k, realHeight)

  // 自适应平均高度应从 550px 限幅至 480px（不再盲用 148px）
  assert.equal(computeAdaptiveEstimatedHeight(measured, keys), VIRTUAL_ESTIMATE_MAX_PX)
  assert.equal(
    computeAdaptiveEstimatedHeight(new Map([["tiny", 20]]), ["tiny"]),
    VIRTUAL_ESTIMATE_MIN_PX
  )

  for (let round = 1; round <= 4; round += 1) {
    // 用户每次上滚回到顶部附近（scrollTop = 80px）触发上一页加载
    const scrollTopBeforePrepend = 80
    const batchStart = 120 - round * 30
    const prepended = Array.from({ length: 30 }, (_, i) => `seq-${batchStart + i}`)
    const nextKeys = [...prepended, ...keys]
    const shift = detectPrependShift(keys, nextKeys)
    assert.equal(shift, 30)

    // 前插当帧（尚未实测新页、scrollTop 仍处于旧顶部附近）必须同时包含原锚点且 topSpacer 不侵入视口
    const duringPrepend = computeVirtualWindow({
      itemKeys: nextKeys,
      measuredHeights: measured,
      scrollTop: scrollTopBeforePrepend,
      viewportHeight,
      gapPx,
      prependRevealShift: shift,
    })
    if (nextKeys.length > VIRTUAL_WINDOW_THRESHOLD) {
      assert.equal(duringPrepend.virtualized, true)
      assert.ok(duringPrepend.startIndex <= shift && shift <= duringPrepend.endIndex)
      assert.ok(
        duringPrepend.topSpacerPx <=
          Math.max(0, scrollTopBeforePrepend - VIRTUAL_TOP_SPACER_GUARD_PX),
        `第 ${round} 次 prepend 当帧 topSpacerPx(${duringPrepend.topSpacerPx}) 不得超过 scrollTop-160`
      )
    }

    // 模拟 DOM 挂载后测得新页全部为 550px，alignAnchor 将真实 scrollTop 推进 30 * (550 + 20)
    for (const k of prepended) measured.set(k, realHeight)
    const settledScrollTop = scrollTopBeforePrepend + 30 * (realHeight + gapPx)

    const settled = computeVirtualWindow({
      itemKeys: nextKeys,
      measuredHeights: measured,
      scrollTop: settledScrollTop,
      viewportHeight,
      gapPx,
    })
    if (nextKeys.length > VIRTUAL_WINDOW_THRESHOLD) {
      assert.equal(settled.virtualized, true)
      assert.ok(
        settled.topSpacerPx <= Math.max(0, settledScrollTop - VIRTUAL_TOP_SPACER_GUARD_PX),
        `第 ${round} 次 prepend 稳定后 topSpacerPx(${settled.topSpacerPx}) 必须严格位于视口上方`
      )
      assert.ok(settled.startIndex <= shift && shift <= settled.endIndex)
    }
    keys = nextKeys
  }
  assert.equal(keys.length, 150)

  const virtualHookSrc = readSrc("hooks/use-virtual-message-window.ts")
  const sessionsSrc = readSrc("views/sessions-view.tsx")
  assert.equal(/pendingPrependDelta/.test(virtualHookSrc), false)
  assert.match(virtualHookSrc, /captureFirstVisibleVirtualAnchor/)
  assert.match(virtualHookSrc, /viewport\.scrollTop \+= drift/)
  assert.ok(
    sessionsSrc.indexOf("pendingPrependAnchorRef.current") <
      sessionsSrc.indexOf("useVirtualMessageWindow({"),
    "SessionsView 必须先运行 alignAnchor 再同步 useVirtualMessageWindow"
  )
})

test("晚挂载 callback ref 绑定与超高视口首屏未满自动补历史（含上限保护）", () => {
  assert.equal(AUTO_FILL_VIEWPORT_MARGIN_PX, 120)
  assert.equal(MAX_AUTO_FILL_PAGES_PER_SCOPE, 4)

  // 未满一屏且还有历史时应自动触发补页（直到达到上限 4 页）
  for (let page = 0; page < MAX_AUTO_FILL_PAGES_PER_SCOPE; page += 1) {
    assert.equal(
      canAutoFillViewportHistory({
        hasMore: true,
        loadingInitial: false,
        loadingOlder: false,
        olderError: false,
        itemCount: 8 + page * 10,
        scrollHeight: 2400,
        clientHeight: 2400,
        autoFilledPages: page,
      }),
      true
    )
  }
  // 达到每 scope 上限后停止自动补页防止死循环
  assert.equal(
    canAutoFillViewportHistory({
      hasMore: true,
      loadingInitial: false,
      loadingOlder: false,
      olderError: false,
      itemCount: 48,
      scrollHeight: 2400,
      clientHeight: 2400,
      autoFilledPages: MAX_AUTO_FILL_PAGES_PER_SCOPE,
    }),
    false
  )
  // 视口已被足够历史填满超出余量（> clientHeight + 120）后交还正常顶部哨兵翻页
  assert.equal(
    canAutoFillViewportHistory({
      hasMore: true,
      loadingInitial: false,
      loadingOlder: false,
      olderError: false,
      itemCount: 40,
      scrollHeight: 2650,
      clientHeight: 2400,
      autoFilledPages: 1,
    }),
    false
  )

  const virtualHookSrc = readSrc("hooks/use-virtual-message-window.ts")
  const tailHookSrc = readSrc("hooks/use-tail-message-scroller.ts")
  const botGroupsSrc = readSrc("views/botgroups-view.tsx")
  const sessionsSrc = readSrc("views/sessions-view.tsx")
  assert.match(virtualHookSrc, /viewportElement\?: HTMLDivElement \| null/)
  assert.match(virtualHookSrc, /const hasItems = itemKeys\.length > 0/)
  assert.match(virtualHookSrc, /\[scopeKey, viewportElement, viewportRef, hasItems\]/)
  assert.match(tailHookSrc, /setViewportRef/)
  assert.match(tailHookSrc, /canAutoFillViewportHistory/)
  assert.match(botGroupsSrc, /ref=\{setFeedViewportRef\}/)
  assert.match(botGroupsSrc, /viewportElement:\s*feedViewportNode/)
  assert.match(sessionsSrc, /ref=\{setViewportRef\}/)
  assert.match(sessionsSrc, /viewportElement:\s*viewportNode/)
  assert.match(sessionsSrc, /canAutoFillViewportHistory/)
})

test("P0-1/P0-2: MessageScrollerViewport 内置防锚点与热点组件 RO 安全守卫", () => {
  const scrollerSrc = readSrc("components/ui/message-scroller.tsx")
  const pluginSlotsSrc = readSrc("components/plugins/plugin-placement-slots.tsx")
  const approvalSrc = readSrc("components/chat-approval-bar.tsx")
  const dispatchSrc = readSrc("components/dispatch-body.tsx")
  const composerSrc = readSrc("components/botgroup-mention-composer-input.tsx")

  assert.match(scrollerSrc, /\[overflow-anchor:none\]/)
  assert.match(pluginSlotsSrc, /widths\.pop\(\) \?\? 0/)
  assert.match(pluginSlotsSrc, /typeof ResizeObserver !== "function"/)
  assert.match(pluginSlotsSrc, /new ResizeObserver\(scheduleMeasure\)/)
  assert.match(approvalSrc, /typeof ResizeObserver !== "function"/)
  assert.match(approvalSrc, /new ResizeObserver\(scheduleMeasure\)/)
  assert.doesNotMatch(dispatchSrc, /body\.current!/)
  assert.match(dispatchSrc, /height > 316 : height > 324/)
  assert.match(composerSrc, /const el = root\.current\s+if \(!el \|\| composing\.current\) return/)
})



