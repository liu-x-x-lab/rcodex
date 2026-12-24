import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import * as React from "react"
import { act, createElement, useLayoutEffect, useRef, useSyncExternalStore } from "react"
import { createServer } from "vite"

const GAP_PX = 8
const VIEWPORT_HEIGHT = 600
const ESTIMATE_PX = 148
const LONG_MSG_HEIGHT = 900
const TOTAL_ITEMS = 120

/** 模拟类似 Base UI MenuRoot / ContextMenu 的同步 useSyncExternalStore 订阅子组件 */
function createMiniStore(initial = 0) {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => value,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    bump: () => {
      value += 1
      for (const l of Array.from(listeners)) l()
    },
  }
}

test("动态高度虚拟窗口源码保留单帧补偿熔断并禁止补偿后同步 setViewportMetrics", () => {
  const src = readFileSync(
    new URL("../src/hooks/use-virtual-message-window.ts", import.meta.url),
    "utf8"
  )
  assert.match(src, /const MAX_COMPENSATION_SYNC_PER_FRAME = 2/)
  assert.match(src, /if \(didCompensate \|\| pendingMeasurementsBumpRef\.current\)/)
  assert.match(src, /else if \(metricsChanged\)[\s\S]*?compensationSyncCountRef\.current >= MAX_COMPENSATION_SYNC_PER_FRAME[\s\S]*?scheduleMetricsSync\(\)/)
  assert.match(src, /scheduleSyncCountReset\(\)/)
  assert.match(src, /if \(typeof ResizeObserver !== "function"\) \{\s*return \(\) => cancelPendingFlush\(\)/)
  assert.match(src, /cancelPendingFlush\(\)/)
})

test("上翻跨越 900px 未测长消息与同步订阅子组件不触发 React #185，rAF 后原子收敛", async (t) => {
  GlobalRegistrator.register()
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)

  const server = await createServer({
    configFile: false,
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  const { createRoot } = await import("react-dom/client")
  const container = document.createElement("div")
  document.body.appendChild(container)
  const root = createRoot(container)

  const originalRaf = window.requestAnimationFrame
  const originalCaf = window.cancelAnimationFrame
  const rafQueue = new Map<number, FrameRequestCallback>()
  let rafSeq = 1
  window.requestAnimationFrame = (cb) => {
    const id = rafSeq++
    rafQueue.set(id, cb)
    return id
  }
  window.cancelAnimationFrame = (id) => {
    rafQueue.delete(id)
  }

  const flushNextRafFrame = async () => {
    const pending = Array.from(rafQueue.entries())
    rafQueue.clear()
    await act(async () => {
      for (const [, cb] of pending) {
        cb(performance.now())
      }
    })
  }

  t.after(async () => {
    window.requestAnimationFrame = originalRaf
    window.cancelAnimationFrame = originalCaf
    await act(() => root.unmount())
    container.remove()
    await server.close()
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT")
    await GlobalRegistrator.unregister()
  })

  const { useVirtualMessageWindow } = await server.ssrLoadModule(
    "/src/hooks/use-virtual-message-window.ts"
  )

  const keys = Array.from({ length: TOTAL_ITEMS }, (_, i) => `m-${i}`)
  const longKey = "m-50"
  const realHeightOf = (key: string) => (key === longKey ? LONG_MSG_HEIGHT : ESTIMATE_PX)

  let latestWindow: {
    startIndex: number
    endIndex: number
    topSpacerPx: number
    bottomSpacerPx: number
    virtualized: boolean
  } | null = null
  let commitsInCurrentFrame = 0
  let viewportNode: HTMLDivElement | null = null
  let currentTopSpacer = 0
  let currentRenderedKeys: string[] = []
  let scrollTopValue = 0
  let cancelledCount = 0
  window.cancelAnimationFrame = (id) => {
    if (rafQueue.delete(id)) cancelledCount += 1
  }

  const menuStore = createMiniStore()

  // 模拟真实 DOM 排版几何：依赖当前 topSpacerPx + 每条已挂载消息真实高度
  const computeItemLayout = (key: string) => {
    const pos = currentRenderedKeys.indexOf(key)
    let top = currentTopSpacer
    if (pos >= 0) {
      for (let i = 0; i < pos; i += 1) {
        top += realHeightOf(currentRenderedKeys[i]) + GAP_PX
      }
    }
    const height = realHeightOf(key)
    return { top, height }
  }

  const computeTotalScrollHeight = () => {
    let h = currentTopSpacer
    for (let i = 0; i < currentRenderedKeys.length; i += 1) {
      h += realHeightOf(currentRenderedKeys[i]) + (i > 0 ? GAP_PX : 0)
    }
    return Math.max(VIEWPORT_HEIGHT + 200, h + (latestWindow?.bottomSpacerPx ?? 0))
  }

  function SyncMenuChild({ itemKey }: { itemKey: string }) {
    const count = useSyncExternalStore(menuStore.subscribe, menuStore.getSnapshot)
    useLayoutEffect(() => {
      // 模拟 Base UI MenuRoot 在长消息首次挂载时同步触发一次 store 更新
      if (itemKey === longKey && count === 0) {
        menuStore.bump()
      }
    }, [itemKey, count])
    return createElement("div", { "data-menu-count": String(count) }, itemKey)
  }

  function Harness({ scopeKey, initialHeight }: { scopeKey: string; initialHeight: number }) {
    const viewportRef = useRef<HTMLDivElement | null>(null)
    const [node, setNode] = React.useState<HTMLDivElement | null>(null)
    const attachRef = React.useCallback((el: HTMLDivElement | null) => {
      viewportRef.current = el
      if (el) {
        Object.defineProperties(el, {
          clientHeight: {
            configurable: true,
            get: () => initialHeight,
          },
          scrollHeight: {
            configurable: true,
            get: () => computeTotalScrollHeight(),
          },
          scrollTop: {
            configurable: true,
            get: () => scrollTopValue,
            set: (v: number) => {
              scrollTopValue = Math.max(0, v)
            },
          },
        })
        el.getBoundingClientRect = () => new DOMRect(0, 0, 800, initialHeight)
        viewportNode = el
      }
      setNode(el)
    }, [initialHeight])

    const win = useVirtualMessageWindow({
      scopeKey,
      itemKeys: keys,
      viewportRef,
      viewportElement: node,
      gapPx: GAP_PX,
      estimatedItemHeight: ESTIMATE_PX,
      pinTail: true,
    })

    const visibleKeys = keys.slice(win.startIndex, win.endIndex + 1)
    latestWindow = win
    currentTopSpacer = win.topSpacerPx
    currentRenderedKeys = visibleKeys
    commitsInCurrentFrame += 1

    return createElement(
      "div",
      { ref: attachRef, "data-viewport": "1" },
      visibleKeys.map((key) =>
        createElement(
          "div",
          {
            key,
            "data-virtual-item-key": key,
            ref: (el: HTMLDivElement | null) => {
              if (el) {
                el.getBoundingClientRect = () => {
                  const layout = computeItemLayout(key)
                  return new DOMRect(0, layout.top - scrollTopValue, 800, layout.height)
                }
              }
              win.measureItemRef(key, el)
            },
          },
          createElement(SyncMenuChild, { itemKey: key })
        )
      )
    )
  }

  // 1. 晚挂载视口（0 -> 600）与初始滚动到中部偏下，确保 m-50 尚在窗口上方未挂载
  scrollTopValue = 65 * (ESTIMATE_PX + GAP_PX)
  await act(async () => {
    root.render(createElement(Harness, { scopeKey: "group-a", initialHeight: 0 }))
  })
  assert.equal(latestWindow?.virtualized, true)

  // 从 0 变为 600px，应正常初始化渲染窗口
  await act(async () => {
    root.render(createElement(Harness, { scopeKey: "group-a", initialHeight: VIEWPORT_HEIGHT }))
  })
  assert.ok(viewportNode)
  const beforeScroll = latestWindow!
  assert.ok(beforeScroll.startIndex > 50, `预期初始未挂载 m-50，实际 startIndex=${beforeScroll.startIndex}`)

  // Flush 初始挂载测高 rAF
  await flushNextRafFrame()

  // 2. 模拟用户上翻跨越边界，使 m-50（900px 未测长消息）进入渲染窗口并挂载
  const anchorBefore = viewportNode!.querySelector<HTMLElement>("[data-virtual-item-key]")
  assert.ok(anchorBefore?.dataset.virtualItemKey)

  let guard = 0
  while (latestWindow!.startIndex > 50 && guard < 16) {
    guard += 1
    scrollTopValue = Math.max(0, scrollTopValue - (ESTIMATE_PX + GAP_PX))
    commitsInCurrentFrame = 0
    await act(async () => {
      viewportNode!.dispatchEvent(new Event("scroll"))
    })
    await flushNextRafFrame()
    if (latestWindow!.startIndex <= 50) break
  }

  assert.ok(
    latestWindow!.startIndex <= 50 && latestWindow!.endIndex >= 50,
    `预期 m-50 已进入窗口，实际 [${latestWindow!.startIndex}, ${latestWindow!.endIndex}]`
  )
  // 同帧内 commit 次数严格 ≤ 3（不出现同步乒乓爆栈 #185）
  assert.ok(
    commitsInCurrentFrame <= 3,
    `单帧 commit 次数过多: ${commitsInCurrentFrame}`
  )

  const scrollTopBeforeAtomicFlush = scrollTopValue
  // Flush 合并的测高 + 补偿度量原子提交 rAF
  commitsInCurrentFrame = 0
  await flushNextRafFrame()
  assert.ok(
    latestWindow!.startIndex <= 50 && latestWindow!.endIndex >= 50,
    `原子提交 rAF 后 m-50 应仍在窗口内，实际 [${latestWindow!.startIndex}, ${latestWindow!.endIndex}]`
  )
  assert.ok(
    commitsInCurrentFrame <= 3,
    `原子提交帧内 render 次数过多: ${commitsInCurrentFrame}`
  )
  assert.ok(
    Math.abs(scrollTopValue - scrollTopBeforeAtomicFlush) < 2,
    `scrollTop 应稳定收敛，before=${scrollTopBeforeAtomicFlush}, after=${scrollTopValue}`
  )
  assert.equal(rafQueue.size, 0, "原子提交收敛后不应继续排队 rAF")

  const scrollTopAfterMount = scrollTopValue
  const startAfterRaf = latestWindow!.startIndex
  const topSpacerAfterRaf = latestWindow!.topSpacerPx

  // 再执行一次空 rAF 确认无反弹与震荡
  commitsInCurrentFrame = 0
  await flushNextRafFrame()
  assert.equal(latestWindow!.startIndex, startAfterRaf)
  assert.equal(latestWindow!.topSpacerPx, topSpacerAfterRaf)
  assert.ok(
    Math.abs(scrollTopValue - scrollTopAfterMount) < 2,
    `scrollTop 应稳定收敛，before=${scrollTopAfterMount}, after=${scrollTopValue}`
  )
  assert.equal(commitsInCurrentFrame, 0, "收敛后不应再触发多余 commit")

  // 3. 切换 scopeKey 时取消挂起 rAF，不发生跨群脏写
  // 先触发一次滚动制造挂起 rAF，再立刻切换 scopeKey
  scrollTopValue = Math.max(0, scrollTopValue - 20)
  await act(async () => {
    viewportNode!.dispatchEvent(new Event("scroll"))
  })
  const cancelsBeforeSwitch = cancelledCount
  scrollTopValue = 0
  await act(async () => {
    root.render(createElement(Harness, { scopeKey: "group-b", initialHeight: VIEWPORT_HEIGHT }))
  })
  assert.ok(cancelledCount > cancelsBeforeSwitch, "切换 scopeKey 应取消挂起 rAF")
  await flushNextRafFrame()
  assert.equal(latestWindow!.startIndex, 0)
})

test("非补偿路径 scrollTop 往返 clamp 触发单帧同步熔断降级 rAF，不引爆 React #185", async (t) => {
  GlobalRegistrator.register()
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)

  const server = await createServer({
    configFile: false,
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  const { createRoot } = await import("react-dom/client")
  const container = document.createElement("div")
  document.body.appendChild(container)
  const root = createRoot(container)

  const originalRaf = window.requestAnimationFrame
  const originalCaf = window.cancelAnimationFrame
  const rafQueue = new Map<number, FrameRequestCallback>()
  let rafSeq = 1
  window.requestAnimationFrame = (cb) => {
    const id = rafSeq++
    rafQueue.set(id, cb)
    return id
  }
  window.cancelAnimationFrame = (id) => {
    rafQueue.delete(id)
  }

  const flushNextRafFrame = async () => {
    const pending = Array.from(rafQueue.entries())
    rafQueue.clear()
    await act(async () => {
      for (const [, cb] of pending) cb(performance.now())
    })
  }

  t.after(async () => {
    window.requestAnimationFrame = originalRaf
    window.cancelAnimationFrame = originalCaf
    await act(() => root.unmount())
    container.remove()
    await server.close()
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT")
    await GlobalRegistrator.unregister()
  })

  const { useVirtualMessageWindow } = await server.ssrLoadModule(
    "/src/hooks/use-virtual-message-window.ts"
  )

  const keys = Array.from({ length: 120 }, (_, i) => `c-${i}`)
  let scrollTopValue = 1200
  let toggleFlip = false
  let renderCount = 0
  let viewportNode: HTMLDivElement | null = null
  let hookApi: {
    startIndex: number
    scrollToItemKey: (k: string) => boolean
    alignViewportScrollTop: (top: number) => void
  } | null = null

  function ClampHarness({ scopeKey }: { scopeKey: string }) {
    const viewportRef = useRef<HTMLDivElement | null>(null)
    const [node, setNode] = React.useState<HTMLDivElement | null>(null)
    const attachRef = React.useCallback((el: HTMLDivElement | null) => {
      viewportRef.current = el
      if (el) {
        Object.defineProperties(el, {
          clientHeight: { configurable: true, get: () => 600 },
          scrollHeight: { configurable: true, get: () => 18620 },
          scrollTop: {
            configurable: true,
            get: () => scrollTopValue,
            set: (v: number) => {
              scrollTopValue = Math.max(0, v)
            },
          },
        })
        el.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600)
        viewportNode = el
      }
      setNode(el)
    }, [])

    const win = useVirtualMessageWindow({
      scopeKey,
      itemKeys: keys,
      viewportRef,
      viewportElement: node,
      gapPx: 8,
      estimatedItemHeight: 148,
      pinTail: false,
    })

    // 模拟浏览器 Scroll Anchoring / 亚像素取整在非补偿路径下反复将 scrollTop 推回 1192 <-> 1200
    useLayoutEffect(() => {
      if (toggleFlip) {
        scrollTopValue = scrollTopValue >= 1196 ? 1192 : 1200
      }
    })

    hookApi = win
    renderCount += 1
    return createElement("div", { ref: attachRef, "data-start": String(win.startIndex) })
  }

  await act(async () => {
    root.render(createElement(ClampHarness, { scopeKey: "clamp-a" }))
  })
  await flushNextRafFrame()

  // 开启往返 clamp 震荡并触发一次滚动
  toggleFlip = true
  renderCount = 0
  await act(async () => {
    scrollTopValue = 1200
    viewportNode!.dispatchEvent(new Event("scroll"))
  })
  await flushNextRafFrame()

  // 若无单帧熔断将直接撞破 React 50 次上限抛 #185；现在应受 MAX_COMPENSATION_SYNC_PER_FRAME=2 限制
  assert.ok(
    renderCount <= 6,
    `非补偿路径往返 clamp 应被单帧熔断降级至 rAF，实际 renderCount=${renderCount}`
  )
  // 停止震荡后验证 scrollToItemKey 与 alignViewportScrollTop 不丢度量同步
  toggleFlip = false
  await flushNextRafFrame()
  let jumped = false
  await act(async () => {
    jumped = hookApi!.scrollToItemKey("c-40")
  })
  assert.equal(jumped, true)
  await flushNextRafFrame()
  assert.ok(
    hookApi!.startIndex <= 40,
    `scrollToItemKey 后窗口应包含目标 c-40，实际 startIndex=${hookApi!.startIndex}`
  )
})
