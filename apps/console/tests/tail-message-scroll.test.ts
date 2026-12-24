import assert from "node:assert/strict"
import test from "node:test"
import {
  isScrollViewportLaidOut,
  isViewportNearBottom,
  resolveActivationScrollAction,
  resolveNearBottomOnScroll,
} from "../src/lib/tail-message-scroll.ts"

test("display:none 零宽高容器判定为未布局，正常容器按阈值判定贴底", () => {
  assert.equal(isScrollViewportLaidOut({ clientHeight: 0, scrollHeight: 0 }), false)
  assert.equal(isScrollViewportLaidOut({ clientHeight: 0, scrollHeight: 1200 }), false)
  assert.equal(isScrollViewportLaidOut({ clientHeight: 600, scrollHeight: 0 }), false)
  assert.equal(isScrollViewportLaidOut({ clientHeight: 600, scrollHeight: 1200 }), true)

  assert.equal(
    isViewportNearBottom({ scrollTop: 560, scrollHeight: 1200, clientHeight: 600 }, 48),
    true
  )
  assert.equal(
    isViewportNearBottom({ scrollTop: 500, scrollHeight: 1200, clientHeight: 600 }, 48),
    false
  )
})

test("切回可见态时，贴底或有待滚底意图均直达底部（即使浏览器重置了 scrollTop）", () => {
  assert.deepEqual(
    resolveActivationScrollAction({
      suppressInitialBottom: false,
      pendingInitialBottom: false,
      pendingForceBottom: false,
      wasNearBottom: true,
      savedScrollTop: 1800,
      currentScrollTop: 0,
      maxScrollTop: 2200,
    }),
    { type: "scroll-to-bottom" }
  )

  assert.deepEqual(
    resolveActivationScrollAction({
      suppressInitialBottom: false,
      pendingInitialBottom: false,
      pendingForceBottom: true,
      wasNearBottom: false,
      savedScrollTop: 400,
      currentScrollTop: 400,
      maxScrollTop: 2200,
    }),
    { type: "scroll-to-bottom" }
  )
})

test("切回可见态时，正在翻历史且浏览器归零则恢复原位置，未偏移则保持不变", () => {
  assert.deepEqual(
    resolveActivationScrollAction({
      suppressInitialBottom: false,
      pendingInitialBottom: false,
      pendingForceBottom: false,
      wasNearBottom: false,
      savedScrollTop: 840,
      currentScrollTop: 0,
      maxScrollTop: 2200,
    }),
    { type: "restore-position", scrollTop: 840 }
  )

  // 原阅读位置超出新 maxScrollTop 时钳制在合法范围
  assert.deepEqual(
    resolveActivationScrollAction({
      suppressInitialBottom: false,
      pendingInitialBottom: false,
      pendingForceBottom: false,
      wasNearBottom: false,
      savedScrollTop: 3000,
      currentScrollTop: 0,
      maxScrollTop: 2200,
    }),
    { type: "restore-position", scrollTop: 2200 }
  )

  assert.deepEqual(
    resolveActivationScrollAction({
      suppressInitialBottom: false,
      pendingInitialBottom: false,
      pendingForceBottom: false,
      wasNearBottom: false,
      savedScrollTop: 840,
      currentScrollTop: 840,
      maxScrollTop: 2200,
    }),
    { type: "none" }
  )
})

test("存在外部跳转或首屏滚底未完成时，切回恢复不抢占控制权", () => {
  assert.deepEqual(
    resolveActivationScrollAction({
      suppressInitialBottom: true,
      pendingInitialBottom: false,
      pendingForceBottom: true,
      wasNearBottom: true,
      savedScrollTop: 1800,
      currentScrollTop: 0,
      maxScrollTop: 2200,
    }),
    { type: "none" }
  )

  assert.deepEqual(
    resolveActivationScrollAction({
      suppressInitialBottom: false,
      pendingInitialBottom: true,
      pendingForceBottom: false,
      wasNearBottom: true,
      savedScrollTop: null,
      currentScrollTop: 0,
      maxScrollTop: 2200,
    }),
    { type: "none" }
  )
})

test("内容异步撑高（scrollHeight 增长且用户未上翻）时保持贴底，用户主动上翻则解除贴底", () => {
  // 图片解码/代码高亮/虚拟行高实测撑高 300px，用户未动 scrollTop -> 仍保持贴底
  assert.equal(
    resolveNearBottomOnScroll({
      previousNearBottom: true,
      previousScrollTop: 1400,
      previousScrollHeight: 2000,
      current: { scrollTop: 1400, scrollHeight: 2300, clientHeight: 600 },
      thresholdPx: 48,
    }),
    true
  )

  // 用户主动上翻（scrollTop 变小）-> 立即解除贴底
  assert.equal(
    resolveNearBottomOnScroll({
      previousNearBottom: true,
      previousScrollTop: 1400,
      previousScrollHeight: 2000,
      current: { scrollTop: 1200, scrollHeight: 2000, clientHeight: 600 },
      thresholdPx: 48,
    }),
    false
  )

  // 即使同时发生轻微撑高，只要用户明显上翻仍以用户意图为准
  assert.equal(
    resolveNearBottomOnScroll({
      previousNearBottom: true,
      previousScrollTop: 1400,
      previousScrollHeight: 2000,
      current: { scrollTop: 1100, scrollHeight: 2120, clientHeight: 600 },
      thresholdPx: 48,
    }),
    false
  )

  // 原本就在翻历史时内容撑高不会误恢复贴底
  assert.equal(
    resolveNearBottomOnScroll({
      previousNearBottom: false,
      previousScrollTop: 600,
      previousScrollHeight: 2000,
      current: { scrollTop: 600, scrollHeight: 2400, clientHeight: 600 },
      thresholdPx: 48,
    }),
    false
  )
})
