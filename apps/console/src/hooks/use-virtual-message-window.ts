import * as React from "react"
import {
  computeAdaptiveEstimatedHeight,
  computeVirtualWindow,
  detectPrependShift,
  estimateScrollTopForIndex,
  VIRTUAL_DEFAULT_ESTIMATE_PX,
  VIRTUAL_WINDOW_OVERSCAN,
  VIRTUAL_WINDOW_THRESHOLD,
} from "@/lib/virtual-message-window"

export interface UseVirtualMessageWindowOptions {
  scopeKey: string
  itemKeys: readonly string[]
  viewportRef: React.RefObject<HTMLDivElement | null>
  /** 实际挂载的视口节点（支持从骨架屏/空态晚挂载时立即触发绑定）。 */
  viewportElement?: HTMLDivElement | null
  gapPx: number
  overscan?: number
  threshold?: number
  estimatedItemHeight?: number
  pinTail?: boolean
}

interface VisibleVirtualAnchor {
  key: string
  offsetTop: number
}

function compensateAnchor(viewport: HTMLElement, drift: number) {
  viewport.scrollTop += drift
}

function setViewportTop(viewport: HTMLElement, nextTop: number) {
  viewport.scrollTop = nextTop
}

function escapeSelectorAttr(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value)
  }
  return value.replace(/["\\]/g, "\\$&")
}

function captureFirstVisibleVirtualAnchor(
  viewport: HTMLElement
): VisibleVirtualAnchor | null {
  const viewportRect = viewport.getBoundingClientRect()
  const nodes = viewport.querySelectorAll<HTMLElement>("[data-virtual-item-key]")
  for (const el of nodes) {
    const rect = el.getBoundingClientRect()
    if (rect.bottom > viewportRect.top + 4) {
      const key = el.dataset.virtualItemKey
      if (key) {
        return {
          key,
          offsetTop: rect.top - viewportRect.top,
        }
      }
    }
  }
  return null
}

const MAX_COMPENSATION_SYNC_PER_FRAME = 2

/**
 * 轻量动态高度虚拟窗口 Hook：
 * - 超阈值（默认 > 80 条）自动开启窗口化渲染并缓存每条已测实际高度；
 * - 历史前插（prepend）当帧同框保留原锚点与上方新页，等待真实 DOM alignAnchor 后直接以真实 scrollTop 同步；
 * - 上方条目实测高度变化或 topSpacerPx 变更时，按真实 DOM 锚点位移即时补偿 viewport.scrollTop；
 * - 补偿后的视口度量与待发布测高快照合并到同一次 rAF 原子提交，杜绝同步乒乓触发 React #185；
 * - 支持离屏键一键跳转并同步挂载目标节点。
 */
export function useVirtualMessageWindow(options: UseVirtualMessageWindowOptions) {
  const {
    scopeKey,
    itemKeys,
    viewportRef,
    viewportElement,
    gapPx,
    overscan = VIRTUAL_WINDOW_OVERSCAN,
    threshold = VIRTUAL_WINDOW_THRESHOLD,
    estimatedItemHeight,
    pinTail = true,
  } = options

  const measuredHeightsRef = React.useRef<Map<string, number>>(new Map())
  // 真实测量留在回调内，每帧最多发布一次只读快照；滚动时复用，不逐行更新状态。
  const [measurements, setMeasurements] = React.useState(() => ({
    scopeKey, heights: new Map<string, number>(),
  }))
  const [pinnedKey, setPinnedKey] = React.useState<string | null>(null)
  const [viewportMetrics, setViewportMetrics] = React.useState<{
    scrollTop: number
    viewportHeight: number
  }>({
    scrollTop: 0,
    viewportHeight: 0,
  })

  const prevScopeKeyRef = React.useRef(scopeKey)
  const [previous, setPrevious] = React.useState({ scopeKey, itemKeys })
  const latestItemKeysRef = React.useRef(itemKeys)
  const viewportElementRef = React.useRef<HTMLDivElement | null | undefined>(viewportElement)
  const viewportMetricsRef = React.useRef(viewportMetrics)
  const itemElementsRef = React.useRef<Map<string, HTMLElement>>(new Map())
  const refCallbacksRef = React.useRef<Map<string, (el: HTMLElement | null) => void>>(new Map())
  const observerRef = React.useRef<ResizeObserver | null>(null)
  const measureBumpRafRef = React.useRef<number | null>(null)
  const syncResetRafRef = React.useRef<number | null>(null)
  const scrollRafRef = React.useRef<number | null>(null)
  const pendingMeasurementsBumpRef = React.useRef(false)
  const pendingMetricsSyncRef = React.useRef(false)
  const pendingPreviousSyncRef = React.useRef(false)
  const compensationSyncCountRef = React.useRef(0)
  const lastSyncedScrollTopRef = React.useRef<number>(0)
  const anchorSnapshotRef = React.useRef<VisibleVirtualAnchor | null>(null)

  React.useLayoutEffect(() => {
    latestItemKeysRef.current = itemKeys
    viewportElementRef.current = viewportElement
    viewportMetricsRef.current = viewportMetrics
  }, [itemKeys, viewportElement, viewportMetrics])

  const cancelPendingFlush = React.useCallback(() => {
    if (measureBumpRafRef.current !== null) {
      window.cancelAnimationFrame(measureBumpRafRef.current)
      measureBumpRafRef.current = null
    }
    if (syncResetRafRef.current !== null) {
      window.cancelAnimationFrame(syncResetRafRef.current)
      syncResetRafRef.current = null
    }
    pendingMeasurementsBumpRef.current = false
    pendingMetricsSyncRef.current = false
    pendingPreviousSyncRef.current = false
    compensationSyncCountRef.current = 0
  }, [])

  const scheduleSyncCountReset = React.useCallback(() => {
    if (syncResetRafRef.current !== null) return
    syncResetRafRef.current = window.requestAnimationFrame(() => {
      syncResetRafRef.current = null
      compensationSyncCountRef.current = 0
    })
  }, [])

  // 在同一次 rAF 内批量提交待发布测高快照与补偿后视口度量，保证 computeVirtualWindow 视图原子一致。
  const flushPendingUpdates = React.useCallback(() => {
    measureBumpRafRef.current = null
    if (syncResetRafRef.current !== null) {
      window.cancelAnimationFrame(syncResetRafRef.current)
      syncResetRafRef.current = null
    }
    compensationSyncCountRef.current = 0
    const needMeasurements = pendingMeasurementsBumpRef.current
    const needMetrics = pendingMetricsSyncRef.current
    const needPrevious = pendingPreviousSyncRef.current
    pendingMeasurementsBumpRef.current = false
    pendingMetricsSyncRef.current = false
    pendingPreviousSyncRef.current = false

    const currentScope = prevScopeKeyRef.current
    if (needPrevious) {
      const latestKeys = latestItemKeysRef.current
      setPrevious((prev) =>
        prev.scopeKey === currentScope &&
        prev.itemKeys.length === latestKeys.length &&
        prev.itemKeys[0] === latestKeys[0]
          ? prev
          : { scopeKey: currentScope, itemKeys: latestKeys }
      )
    }
    if (needMeasurements) {
      setMeasurements({
        scopeKey: currentScope,
        heights: new Map(measuredHeightsRef.current),
      })
    }
    if (needMetrics) {
      const viewport = viewportElementRef.current ?? viewportRef.current
      if (viewport && viewport.clientHeight > 0) {
        const nextTop = viewport.scrollTop
        const nextHeight = viewport.clientHeight
        lastSyncedScrollTopRef.current = nextTop
        anchorSnapshotRef.current = captureFirstVisibleVirtualAnchor(viewport)
        setViewportMetrics((prev) =>
          Math.abs(prev.scrollTop - nextTop) < 1 &&
          Math.abs(prev.viewportHeight - nextHeight) < 1
            ? prev
            : { scrollTop: nextTop, viewportHeight: nextHeight }
        )
      }
    }
  }, [viewportRef])

  const scheduleAtomicFlush = React.useCallback(() => {
    if (measureBumpRafRef.current !== null) return
    measureBumpRafRef.current = window.requestAnimationFrame(flushPendingUpdates)
  }, [flushPendingUpdates])

  const scheduleMeasureBump = React.useCallback(() => {
    pendingMeasurementsBumpRef.current = true
    scheduleAtomicFlush()
  }, [scheduleAtomicFlush])

  const scheduleMetricsSyncRef = React.useRef<() => void>(() => {})
  // 无条件幂等置位并合并进单次 rAF，避免补偿或熔断降级路径丢同步真实 viewport.scrollTop。
  const scheduleMetricsSync = React.useCallback(() => {
    pendingMetricsSyncRef.current = true
    scheduleAtomicFlush()
  }, [scheduleAtomicFlush])

  React.useLayoutEffect(() => {
    scheduleMetricsSyncRef.current = scheduleMetricsSync
  }, [scheduleMetricsSync])

  // 切换会话或群聊时取消挂起 rAF 并重置行高缓存、锚点快照与固定定位键，避免跨群脏写
  React.useLayoutEffect(() => {
    if (prevScopeKeyRef.current === scopeKey) return
    prevScopeKeyRef.current = scopeKey
    cancelPendingFlush()
    if (scrollRafRef.current !== null) {
      window.cancelAnimationFrame(scrollRafRef.current)
      scrollRafRef.current = null
    }
    setMeasurements({ scopeKey, heights: new Map() })
    measuredHeightsRef.current.clear()
    itemElementsRef.current.clear()
    refCallbacksRef.current.clear()
    anchorSnapshotRef.current = null
    setPinnedKey(null)
    const viewport = viewportElement ?? viewportRef.current
    const top = viewport?.scrollTop ?? 0
    const height = viewport?.clientHeight ?? 0
    lastSyncedScrollTopRef.current = top
    viewportMetricsRef.current = { scrollTop: top, viewportHeight: height }
    setViewportMetrics({
      scrollTop: top,
      viewportHeight: height,
    })
  }, [scopeKey, itemKeys, viewportElement, viewportRef, cancelPendingFlush])

  // 清理已从列表淘汰的旧键，防止长会话翻页无限堆积测量缓存
  React.useEffect(() => {
    const cache = measuredHeightsRef.current
    const cbMap = refCallbacksRef.current
    if (cache.size <= itemKeys.length + 32 && cbMap.size <= itemKeys.length + 32) return
    const activeSet = new Set(itemKeys)
    for (const key of Array.from(cache.keys())) {
      if (!activeSet.has(key)) cache.delete(key)
    }
    for (const key of Array.from(cbMap.keys())) {
      if (!activeSet.has(key)) cbMap.delete(key)
    }
    setMeasurements({ scopeKey, heights: new Map(cache) })
  }, [itemKeys, scopeKey])

  // 当帧识别前插偏移量（不盲估修改 scrollTop，交由真实 DOM alignAnchor 后回写）
  const prependRevealShift = React.useMemo(() => {
    if (previous.scopeKey !== scopeKey) return 0
    return detectPrependShift(previous.itemKeys, itemKeys)
  }, [scopeKey, itemKeys, previous])

  // 计算最终可见窗口（纳入测量快照 以响应行高异步变化）
  const windowRange = React.useMemo(() => {
    return computeVirtualWindow({
      itemKeys,
      measuredHeights: measurements.scopeKey === scopeKey ? measurements.heights : new Map(),
      scrollTop: viewportMetrics.scrollTop,
      viewportHeight: viewportMetrics.viewportHeight,
      gapPx,
      overscan,
      threshold,
      estimatedItemHeight,
      pinTail,
      pinnedKey,
      prependRevealShift,
    })
  }, [
    measurements,
    scopeKey,
    itemKeys,
    viewportMetrics.scrollTop,
    viewportMetrics.viewportHeight,
    gapPx,
    overscan,
    threshold,
    estimatedItemHeight,
    pinTail,
    pinnedKey,
    prependRevealShift,
  ])

  // 测高变动 / topSpacer 变更 / 前插 alignAnchor 完成后，基于真实 DOM 锚点即时补偿；
  // 发生锚点补偿或存在待发布实测高度时，禁止同步调用 setViewportMetrics 强推 startIndex，统一合并至 rAF 原子提交。
  React.useLayoutEffect(() => {
    const viewport = viewportElement ?? viewportRef.current
    let didCompensate = false

    if (viewport && viewport.clientHeight > 0) {
      const externalScrollMoved =
        Math.abs(viewport.scrollTop - lastSyncedScrollTopRef.current) >= 1
      const distanceFromBottom =
        viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight
      const nearBottom = pinTail && distanceFromBottom <= 140

      if (!externalScrollMoved && !nearBottom && anchorSnapshotRef.current) {
        const anchor = anchorSnapshotRef.current
        const anchorEl = viewport.querySelector<HTMLElement>(
          `[data-virtual-item-key="${escapeSelectorAttr(anchor.key)}"]`
        )
        if (anchorEl) {
          const nextOffsetTop =
            anchorEl.getBoundingClientRect().top - viewport.getBoundingClientRect().top
          const drift = nextOffsetTop - anchor.offsetTop
          if (Math.abs(drift) >= 1) {
            compensateAnchor(viewport, drift)
            didCompensate = true
          }
        }
      }

      const syncedTop = viewport.scrollTop
      const syncedHeight = viewport.clientHeight
      lastSyncedScrollTopRef.current = syncedTop
      anchorSnapshotRef.current = captureFirstVisibleVirtualAnchor(viewport)

      const metricsChanged =
        Math.abs(viewportMetricsRef.current.scrollTop - syncedTop) >= 1 ||
        Math.abs(viewportMetricsRef.current.viewportHeight - syncedHeight) >= 1

      if (didCompensate || pendingMeasurementsBumpRef.current) {
        if (metricsChanged || pendingMeasurementsBumpRef.current) {
          scheduleMetricsSync()
        }
      } else if (metricsChanged) {
        // 纵深熔断：即使非补偿路径出现外部 Scroll Anchoring / 亚像素往返 clamp，
        // 单帧同步 setViewportMetrics 也不超过 MAX_COMPENSATION_SYNC_PER_FRAME 次，超限降级至 rAF。
        if (compensationSyncCountRef.current >= MAX_COMPENSATION_SYNC_PER_FRAME) {
          scheduleMetricsSync()
        } else {
          compensationSyncCountRef.current += 1
          scheduleSyncCountReset()
          viewportMetricsRef.current = { scrollTop: syncedTop, viewportHeight: syncedHeight }
          setViewportMetrics((prev) =>
            Math.abs(prev.scrollTop - syncedTop) < 1 &&
            Math.abs(prev.viewportHeight - syncedHeight) < 1
              ? prev
              : { scrollTop: syncedTop, viewportHeight: syncedHeight }
          )
        }
      }
    }

    if (didCompensate || pendingMeasurementsBumpRef.current) {
      pendingPreviousSyncRef.current = true
      scheduleAtomicFlush()
      return
    }
    setPrevious((prev) => prev.scopeKey === scopeKey &&
      prev.itemKeys.length === itemKeys.length && prev.itemKeys[0] === itemKeys[0]
      ? prev : { scopeKey, itemKeys })
  }, [
    scopeKey,
    viewportElement,
    viewportRef,
    itemKeys,
    measurements,
    windowRange.topSpacerPx,
    windowRange.startIndex,
    pinTail,
    scheduleMetricsSync,
    scheduleAtomicFlush,
    scheduleSyncCountReset,
  ])

  const hasItems = itemKeys.length > 0
  // 监听视口滚动与容器尺寸变化（同时依赖 viewportElement 与 itemKeys.length > 0，兼容晚挂载）
  React.useLayoutEffect(() => {
    const viewport = viewportElement ?? viewportRef.current
    if (!viewport) return

    const syncMetrics = () => {
      // 保活隐藏态（display: none）下忽略零高度快照，保留切走前的锚点与滚动度量。
      if (viewport.clientHeight <= 0) return
      const nextTop = viewport.scrollTop
      const nextHeight = viewport.clientHeight
      lastSyncedScrollTopRef.current = nextTop
      anchorSnapshotRef.current = captureFirstVisibleVirtualAnchor(viewport)
      if (pendingMeasurementsBumpRef.current) {
        scheduleMetricsSyncRef.current()
        return
      }
      viewportMetricsRef.current = { scrollTop: nextTop, viewportHeight: nextHeight }
      setViewportMetrics((prev) =>
        Math.abs(prev.scrollTop - nextTop) < 1 &&
        Math.abs(prev.viewportHeight - nextHeight) < 1
          ? prev
          : { scrollTop: nextTop, viewportHeight: nextHeight }
      )
    }

    syncMetrics()
    const handleScroll = () => {
      if (viewport.clientHeight <= 0) return
      lastSyncedScrollTopRef.current = viewport.scrollTop
      anchorSnapshotRef.current = captureFirstVisibleVirtualAnchor(viewport)
      if (scrollRafRef.current !== null) return
      scrollRafRef.current = window.requestAnimationFrame(() => {
        scrollRafRef.current = null
        syncMetrics()
      })
    }

    viewport.addEventListener("scroll", handleScroll, { passive: true })
    const resizeObserver =
      typeof ResizeObserver === "function" ? new ResizeObserver(syncMetrics) : null
    resizeObserver?.observe(viewport)

    return () => {
      viewport.removeEventListener("scroll", handleScroll)
      resizeObserver?.disconnect()
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current)
        scrollRafRef.current = null
      }
    }
  }, [scopeKey, viewportElement, viewportRef, hasItems])

  // 单例 ResizeObserver 动态追踪已挂载消息行的真实高度
  React.useEffect(() => {
    if (typeof ResizeObserver !== "function") {
      return () => cancelPendingFlush()
    }
    const observer = new ResizeObserver((entries) => {
      let changed = false
      for (const entry of entries) {
        const el = entry.target as HTMLElement
        const key = el.dataset.virtualItemKey
        if (!key) continue
        const measured = Math.round(el.getBoundingClientRect().height)
        if (measured <= 0) continue
        const prev = measuredHeightsRef.current.get(key)
        if (prev === undefined || Math.abs(prev - measured) >= 2) {
          measuredHeightsRef.current.set(key, measured)
          changed = true
        }
      }
      if (changed) scheduleMeasureBump()
    })
    observerRef.current = observer
    for (const el of itemElementsRef.current.values()) {
      observer.observe(el)
    }
    return () => {
      observer.disconnect()
      observerRef.current = null
      cancelPendingFlush()
    }
  }, [scheduleMeasureBump, cancelPendingFlush])

  const measureItemRef = React.useCallback(
    (key: string, el: HTMLElement | null) => {
      const prevEl = itemElementsRef.current.get(key)
      if (prevEl === el) return
      if (prevEl) {
        observerRef.current?.unobserve(prevEl)
        itemElementsRef.current.delete(key)
      }
      if (!el) return
      el.dataset.virtualItemKey = key
      itemElementsRef.current.set(key, el)
      observerRef.current?.observe(el)
      const measured = Math.round(el.getBoundingClientRect().height)
      if (measured > 0) {
        const prevHeight = measuredHeightsRef.current.get(key)
        if (prevHeight === undefined || Math.abs(prevHeight - measured) >= 2) {
          measuredHeightsRef.current.set(key, measured)
          scheduleMeasureBump()
        }
      }
    },
    [scheduleMeasureBump]
  )

  /** 离屏目标一键挂载并按预估位置滚入，供精确 DOM 高亮对齐。 */
  const scrollToItemKey = React.useCallback(
    (key: string) => {
      const idx = itemKeys.indexOf(key)
      if (idx < 0) return false
      anchorSnapshotRef.current = null
      setPinnedKey(key)
      const viewport = viewportElement ?? viewportRef.current
      if (viewport) {
        const resolvedEstimate =
          estimatedItemHeight ??
          computeAdaptiveEstimatedHeight(
            measuredHeightsRef.current,
            itemKeys,
            VIRTUAL_DEFAULT_ESTIMATE_PX
          )
        const nextTop = estimateScrollTopForIndex(
          idx,
          itemKeys,
          measuredHeightsRef.current,
          viewport.clientHeight,
          gapPx,
          resolvedEstimate
        )
        setViewportTop(viewport, nextTop)
        lastSyncedScrollTopRef.current = nextTop
        pendingMetricsSyncRef.current = false
        compensationSyncCountRef.current = 0
        viewportMetricsRef.current = {
          scrollTop: nextTop,
          viewportHeight: viewport.clientHeight,
        }
        setViewportMetrics({
          scrollTop: nextTop,
          viewportHeight: viewport.clientHeight,
        })
      }
      return true
    },
    [itemKeys, viewportElement, viewportRef, gapPx, estimatedItemHeight]
  )

  const alignViewportScrollTop = React.useCallback((nextTop: number) => {
    const viewport = viewportRef.current
    if (!viewport) return
    viewport.scrollTop = nextTop
    // 读取浏览器实际落点，避免边界取整和旧锚点导致反向补偿。
    lastSyncedScrollTopRef.current = viewport.scrollTop
    anchorSnapshotRef.current = captureFirstVisibleVirtualAnchor(viewport)
    pendingMetricsSyncRef.current = false
    compensationSyncCountRef.current = 0
    viewportMetricsRef.current = {
      scrollTop: viewport.scrollTop,
      viewportHeight: viewport.clientHeight,
    }
    setViewportMetrics({ scrollTop: viewport.scrollTop, viewportHeight: viewport.clientHeight })
  }, [viewportRef])

  /** 返回稳定的条目测量 ref 回调，避免父组件重渲染触发 ref 反复卸载挂载。 */
  const getMeasureRef = React.useCallback(
    (key: string) => {
      const existing = refCallbacksRef.current.get(key)
      if (existing) return existing
      const cb = (el: HTMLElement | null) => {
        measureItemRef(key, el)
      }
      refCallbacksRef.current.set(key, cb)
      return cb
    },
    [measureItemRef]
  )

  return {
    ...windowRange,
    measureItemRef,
    getMeasureRef,
    scrollToItemKey,
    alignViewportScrollTop,
    clearPinnedKey: React.useCallback(() => setPinnedKey(null), []),
  }
}
