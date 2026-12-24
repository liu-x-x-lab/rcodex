import * as React from "react"
import {
  isScrollViewportLaidOut,
  isViewportNearBottom,
  resolveActivationScrollAction,
  resolveNearBottomOnScroll,
} from "@/lib/tail-message-scroll"
import { canAutoFillViewportHistory } from "@/lib/virtual-message-window"

const OLDER_PRELOAD_ROOT_MARGIN_PX = 280
const NEAR_BOTTOM_THRESHOLD_PX = 140

interface PendingPrependAnchor {
  anchorMessageId: string | null
  anchorOffsetTop: number
  prevHeight: number
  prevTop: number
}

export interface UseTailMessageScrollerOptions {
  /** 当前会话/群唯一标识；变化时自动重置为“首屏直达底部最新消息”状态。 */
  scopeKey: string
  /** 视图当前是否可见；从保活隐藏态（display: none）切回时自动恢复贴底或原阅读位置。 */
  active?: boolean
  /** 当前已渲染消息数量。 */
  itemCount: number
  /** 首条与末条消息稳定键，用于精准区分“向上前插”与“尾部新增”。 */
  firstItemKey: string
  lastItemKey: string
  /** 尾部内容变化签名（如流式预览或实时执行卡片），仅在已贴底时平滑跟随底部。 */
  nearBottomThreshold?: number
  tailSignature?: string
  /** 是否正在首次加载当前会话/群。 */
  loadingInitial: boolean
  suppressInitialBottom?: boolean
  /** 是否还有更早历史可向上加载。 */
  hasMore: boolean
  /** 是否正在向上加载更早历史。 */
  loadingOlder: boolean
  /** 向上加载失败时暂停自动触发，改由顶部按钮手动重试。 */
  olderError: boolean
  /** 触发加载更早一页的回调。 */
  onLoadOlder: () => void
}

/**
 * 统一的“尾部优先 + 顶部 280px 哨兵无感翻页 + 前插阅读锚点保持”滚动 Hook。
 * 对齐会话流水交互：进入小助手或 BOT 群先展示尾部最新消息，上滑自然往前加载历史且不跳动。
 */
export function useTailMessageScroller(options: UseTailMessageScrollerOptions) {
  const {
    scopeKey,
    active = true,
    itemCount,
    firstItemKey,
    lastItemKey,
    tailSignature = "",
    nearBottomThreshold = NEAR_BOTTOM_THRESHOLD_PX,
    loadingInitial,
    suppressInitialBottom = false,
    hasMore,
    loadingOlder,
    olderError,
    onLoadOlder,
  } = options

  const viewportRef = React.useRef<HTMLDivElement | null>(null)
  const [viewportNode, setViewportNode] = React.useState<HTMLDivElement | null>(null)
  const setViewportRef = React.useCallback((node: HTMLDivElement | null) => {
    viewportRef.current = node
    setViewportNode((prev) => (prev === node ? prev : node))
  }, [])
  const olderSentinelRef = React.useRef<HTMLDivElement | null>(null)
  const loadOlderRef = React.useRef(onLoadOlder)
  const pendingInitialBottomRef = React.useRef(true)
  const pendingForceBottomRef = React.useRef(false)
  const pendingPrependAnchorRef = React.useRef<PendingPrependAnchor | null>(null)
  const autoLoadReadyAtRef = React.useRef(0)
  const autoFillCountRef = React.useRef(0)
  const nearBottomRef = React.useRef(true)
  const activeRef = React.useRef(active)
  activeRef.current = active
  const prevActiveRef = React.useRef(active)
  const savedScrollTopRef = React.useRef<number | null>(null)
  const prevScrollHeightRef = React.useRef<number | null>(null)
  const pendingRestoreOnActivateRef = React.useRef(false)
  const prevScopeKeyRef = React.useRef(scopeKey)
  const prevLastItemKeyRef = React.useRef(lastItemKey)
  const prevTailSignatureRef = React.useRef(tailSignature)

  React.useEffect(() => {
    loadOlderRef.current = onLoadOlder
  }, [onLoadOlder])

  // 切换小助手或群时，重置初始滚底标记与顶部哨兵防误触冷却期。
  React.useLayoutEffect(() => {
    if (prevScopeKeyRef.current === scopeKey) return
    prevScopeKeyRef.current = scopeKey
    prevLastItemKeyRef.current = ""
    prevTailSignatureRef.current = ""
    pendingInitialBottomRef.current = true
    pendingForceBottomRef.current = false
    pendingPrependAnchorRef.current = null
    nearBottomRef.current = true
    savedScrollTopRef.current = null
    prevScrollHeightRef.current = null
    pendingRestoreOnActivateRef.current = false
    autoFillCountRef.current = 0
    autoLoadReadyAtRef.current = Date.now() + 400
  }, [scopeKey])

  // 记录切走隐藏态（display: none）前的真实滚动状态，并在切回时触发一次恢复校准。
  React.useLayoutEffect(() => {
    const wasActive = prevActiveRef.current
    prevActiveRef.current = active
    if (wasActive && !active) {
      const viewport = viewportRef.current
      if (viewport && isScrollViewportLaidOut(viewport)) {
        savedScrollTopRef.current = viewport.scrollTop
        prevScrollHeightRef.current = viewport.scrollHeight
        nearBottomRef.current = isViewportNearBottom(viewport, nearBottomThreshold)
      }
      pendingRestoreOnActivateRef.current = true
    }
  }, [active, nearBottomThreshold])

  // 监听用户滚动位置与异步内容撑高（图片解码/代码高亮/虚拟行高实测），贴底态下自动紧跟底部。
  React.useEffect(() => {
    const viewport = viewportNode ?? viewportRef.current
    if (!viewport) return

    const snapToBottom = () => {
      viewport.scrollTop = viewport.scrollHeight
      savedScrollTopRef.current = viewport.scrollTop
      prevScrollHeightRef.current = viewport.scrollHeight
    }

    const handleScroll = () => {
      // 隐藏态（display: none）下浏览器可能上报归零尺寸与滚动事件，跳过以避免污染阅读状态。
      if (!activeRef.current || !isScrollViewportLaidOut(viewport)) return
      // 首屏滚底尚未执行前，忽略初始 scrollTop=0 对贴底意图的误覆盖。
      if (pendingInitialBottomRef.current) return
      const nextNearBottom = resolveNearBottomOnScroll({
        previousNearBottom: nearBottomRef.current,
        previousScrollTop: savedScrollTopRef.current,
        previousScrollHeight: prevScrollHeightRef.current,
        current: viewport,
        thresholdPx: nearBottomThreshold,
      })
      savedScrollTopRef.current = viewport.scrollTop
      prevScrollHeightRef.current = viewport.scrollHeight
      nearBottomRef.current = nextNearBottom
      // 发送后主动上翻，迟到的回执不再强制回底。
      if (!nextNearBottom) pendingForceBottomRef.current = false
    }

    const handleWheel = (e: WheelEvent) => {
      if (!activeRef.current || pendingInitialBottomRef.current) return
      if (e.deltaY < 0 && viewport.scrollHeight > viewport.clientHeight + 1) {
        nearBottomRef.current = false
        pendingForceBottomRef.current = false
      }
    }

    handleScroll()
    viewport.addEventListener("scroll", handleScroll, { passive: true })
    viewport.addEventListener("wheel", handleWheel, { passive: true })

    // 内容异步撑高（晚于首屏 2 帧）时，若仍处于贴底意图则实时补偿滚至底部。
    const resizeObserver =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(() => {
            if (!activeRef.current || !isScrollViewportLaidOut(viewport)) return
            if (
              pendingInitialBottomRef.current ||
              pendingRestoreOnActivateRef.current ||
              pendingPrependAnchorRef.current ||
              suppressInitialBottom
            ) {
              return
            }
            if (nearBottomRef.current) {
              if (viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight > 1) {
                snapToBottom()
              } else {
                prevScrollHeightRef.current = viewport.scrollHeight
                savedScrollTopRef.current = viewport.scrollTop
              }
            } else {
              prevScrollHeightRef.current = viewport.scrollHeight
            }
          })
        : null
    resizeObserver?.observe(viewport)
    const contentEl = viewport.firstElementChild
    if (contentEl) {
      resizeObserver?.observe(contentEl)
    }

    return () => {
      viewport.removeEventListener("scroll", handleScroll)
      viewport.removeEventListener("wheel", handleWheel)
      resizeObserver?.disconnect()
    }
  }, [scopeKey, active, viewportNode, nearBottomThreshold, suppressInitialBottom])

  /** 在向列表头部前插更早历史前调用，记录当前视口第一条可见消息的精确偏移。 */
  const capturePrependAnchor = React.useCallback(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const viewportRect = viewport.getBoundingClientRect()
    let anchorMessageId: string | null = null
    let anchorOffsetTop = 0
    const nodes = viewport.querySelectorAll<HTMLElement>("[data-message-id]")
    for (const el of nodes) {
      const rect = el.getBoundingClientRect()
      if (rect.bottom > viewportRect.top + 4) {
        anchorMessageId = el.getAttribute("data-message-id")
        anchorOffsetTop = rect.top - viewportRect.top
        break
      }
    }
    pendingPrependAnchorRef.current = {
      anchorMessageId,
      anchorOffsetTop,
      prevHeight: viewport.scrollHeight,
      prevTop: viewport.scrollTop,
    }
  }, [])

  /** 主动要求在下一次消息渲染后滚至底部（例如用户刚发出新消息或点击回到最新）。 */
  const requestScrollToBottom = React.useCallback(() => {
    pendingForceBottomRef.current = true
    nearBottomRef.current = true
    const viewport = viewportRef.current
    if (viewport && activeRef.current && isScrollViewportLaidOut(viewport)) {
      viewport.scrollTop = viewport.scrollHeight
      savedScrollTopRef.current = viewport.scrollTop
      prevScrollHeightRef.current = viewport.scrollHeight
    }
  }, [])

  const suspendAutoScrollForJump = React.useCallback((cooldownMs = 800) => {
    pendingInitialBottomRef.current = false
    pendingForceBottomRef.current = false
    pendingRestoreOnActivateRef.current = false
    pendingPrependAnchorRef.current = null
    nearBottomRef.current = false
    autoLoadReadyAtRef.current = Math.max(autoLoadReadyAtRef.current, Date.now() + cooldownMs)
  }, [])

  // 首屏定位到底部、前插后还原阅读锚点、切回显隐恢复、以及贴底时跟随最新消息。
  React.useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return

    if (suppressInitialBottom) {
      suspendAutoScrollForJump()
      prevLastItemKeyRef.current = lastItemKey
      prevTailSignatureRef.current = tailSignature
      return
    }

    // 隐藏态（display: none）下容器宽高为 0，暂缓滚动并保留待消费的尾部变更与恢复标记。
    if (!active || !isScrollViewportLaidOut(viewport)) {
      return
    }

    // 1) 向上前插历史后优先还原锚点位置
    const pendingAnchor = pendingPrependAnchorRef.current
    if (pendingAnchor) {
      pendingPrependAnchorRef.current = null
      const alignAnchor = () => {
        const el = viewportRef.current
        if (!el) return false
        if (pendingAnchor.anchorMessageId) {
          const escapedId =
            typeof CSS !== "undefined" && typeof CSS.escape === "function"
              ? CSS.escape(pendingAnchor.anchorMessageId)
              : pendingAnchor.anchorMessageId.replace(/["\\]/g, "\\$&")
          const anchorEl = el.querySelector<HTMLElement>(`[data-message-id="${escapedId}"]`)
          if (anchorEl) {
            const nextOffsetTop =
              anchorEl.getBoundingClientRect().top - el.getBoundingClientRect().top
            const drift = nextOffsetTop - pendingAnchor.anchorOffsetTop
            if (Math.abs(drift) > 0.5) {
              el.scrollTop += drift
            }
            return true
          }
        }
        return false
      }
      if (alignAnchor()) {
        const rafId = window.requestAnimationFrame(() => {
          alignAnchor()
        })
        prevLastItemKeyRef.current = lastItemKey
        return () => window.cancelAnimationFrame(rafId)
      }
      const delta = viewport.scrollHeight - pendingAnchor.prevHeight
      if (delta > 0) {
        viewport.scrollTop = pendingAnchor.prevTop + delta
      }
      prevLastItemKeyRef.current = lastItemKey
      return
    }

    // 2) 首屏数据到达后立即直达最底部，杜绝先停顶部再慢慢加载的观感
    if (pendingInitialBottomRef.current) {
      if (loadingInitial || itemCount === 0) return
      pendingInitialBottomRef.current = false
      pendingRestoreOnActivateRef.current = false
      nearBottomRef.current = true
      autoLoadReadyAtRef.current = Date.now() + 320
      viewport.scrollTop = viewport.scrollHeight
      savedScrollTopRef.current = viewport.scrollTop
      prevScrollHeightRef.current = viewport.scrollHeight
      prevLastItemKeyRef.current = lastItemKey
      prevTailSignatureRef.current = tailSignature
      // 次帧再校准一次，消除 content-visibility:auto 与 Markdown 排版导致的高度差
      let raf2 = 0
      const raf1 = window.requestAnimationFrame(() => {
        if (activeRef.current && viewportRef.current && nearBottomRef.current && isScrollViewportLaidOut(viewportRef.current)) {
          viewportRef.current.scrollTop = viewportRef.current.scrollHeight
          savedScrollTopRef.current = viewportRef.current.scrollTop
          prevScrollHeightRef.current = viewportRef.current.scrollHeight
        }
        raf2 = window.requestAnimationFrame(() => {
          if (activeRef.current && viewportRef.current && nearBottomRef.current && isScrollViewportLaidOut(viewportRef.current)) {
            viewportRef.current.scrollTop = viewportRef.current.scrollHeight
            savedScrollTopRef.current = viewportRef.current.scrollTop
            prevScrollHeightRef.current = viewportRef.current.scrollHeight
          }
        })
      })
      return () => {
        window.cancelAnimationFrame(raf1)
        if (raf2) window.cancelAnimationFrame(raf2)
      }
    }

    // 2.5) 从保活隐藏态切回可见态时，恢复贴底（含后台新消息与浏览器归零）或原阅读位置。
    if (pendingRestoreOnActivateRef.current && !loadingInitial && itemCount > 0) {
      pendingRestoreOnActivateRef.current = false
      const maxScrollTop = Math.max(0, viewport.scrollHeight - viewport.clientHeight)
      const action = resolveActivationScrollAction({
        suppressInitialBottom,
        pendingInitialBottom: pendingInitialBottomRef.current,
        pendingForceBottom: pendingForceBottomRef.current,
        wasNearBottom: nearBottomRef.current,
        savedScrollTop: savedScrollTopRef.current,
        currentScrollTop: viewport.scrollTop,
        maxScrollTop,
      })
      prevLastItemKeyRef.current = lastItemKey
      prevTailSignatureRef.current = tailSignature
      if (action.type === "scroll-to-bottom") {
        pendingForceBottomRef.current = false
        nearBottomRef.current = true
        viewport.scrollTop = viewport.scrollHeight
        savedScrollTopRef.current = viewport.scrollTop
        prevScrollHeightRef.current = viewport.scrollHeight
        let raf2 = 0
        const raf1 = window.requestAnimationFrame(() => {
          if (activeRef.current && viewportRef.current && nearBottomRef.current && isScrollViewportLaidOut(viewportRef.current)) {
            viewportRef.current.scrollTop = viewportRef.current.scrollHeight
            savedScrollTopRef.current = viewportRef.current.scrollTop
            prevScrollHeightRef.current = viewportRef.current.scrollHeight
          }
          raf2 = window.requestAnimationFrame(() => {
            if (activeRef.current && viewportRef.current && nearBottomRef.current && isScrollViewportLaidOut(viewportRef.current)) {
              viewportRef.current.scrollTop = viewportRef.current.scrollHeight
              savedScrollTopRef.current = viewportRef.current.scrollTop
              prevScrollHeightRef.current = viewportRef.current.scrollHeight
            }
          })
        })
        return () => {
          window.cancelAnimationFrame(raf1)
          if (raf2) window.cancelAnimationFrame(raf2)
        }
      }
      if (action.type === "restore-position") {
        viewport.scrollTop = action.scrollTop
        savedScrollTopRef.current = viewport.scrollTop
        const appliedTop = viewport.scrollTop
        const rafId = window.requestAnimationFrame(() => {
          const el = viewportRef.current
          if (!el || !activeRef.current || !isScrollViewportLaidOut(el)) return
          // 仅在切回同帧内尚未被用户手动滚走时补偿布局回弹
          if (Math.abs(el.scrollTop - appliedTop) <= 1 && Math.abs(el.scrollTop - action.scrollTop) > 1) {
            el.scrollTop = Math.max(0, Math.min(Math.max(0, el.scrollHeight - el.clientHeight), action.scrollTop))
            savedScrollTopRef.current = el.scrollTop
          }
        })
        return () => window.cancelAnimationFrame(rafId)
      }
      return
    }

    // 3) 尾部出现新消息、流式内容增长或主动要求滚底时，若当前贴近底部则留在底部
    const tailChanged =
      (Boolean(lastItemKey) && lastItemKey !== prevLastItemKeyRef.current) ||
      (Boolean(tailSignature) && tailSignature !== prevTailSignatureRef.current)
    prevLastItemKeyRef.current = lastItemKey
    prevTailSignatureRef.current = tailSignature
    if (pendingForceBottomRef.current || (tailChanged && nearBottomRef.current)) {
      pendingForceBottomRef.current = false
      viewport.scrollTop = viewport.scrollHeight
      savedScrollTopRef.current = viewport.scrollTop
      prevScrollHeightRef.current = viewport.scrollHeight
      const rafId = window.requestAnimationFrame(() => {
        if (activeRef.current && viewportRef.current && nearBottomRef.current && isScrollViewportLaidOut(viewportRef.current)) {
          viewportRef.current.scrollTop = viewportRef.current.scrollHeight
          savedScrollTopRef.current = viewportRef.current.scrollTop
          prevScrollHeightRef.current = viewportRef.current.scrollHeight
        }
      })
      return () => window.cancelAnimationFrame(rafId)
    }
  }, [scopeKey, active, viewportNode, itemCount, firstItemKey, lastItemKey, tailSignature, loadingInitial, suppressInitialBottom, suspendAutoScrollForJump])

  // 顶部 280px 哨兵无感预加载更早历史；超高屏首屏未满时按上限自动补拉直到填满视口。
  React.useEffect(() => {
    const viewport = viewportNode ?? viewportRef.current
    const sentinel = olderSentinelRef.current
    if (
      !active ||
      !viewport ||
      !sentinel ||
      suppressInitialBottom ||
      !scopeKey ||
      !hasMore ||
      loadingInitial ||
      loadingOlder ||
      olderError ||
      itemCount === 0
    ) {
      return
    }

    let deferredTimer: number | null = null
    const maybeTrigger = () => {
      if (pendingInitialBottomRef.current) return
      const remaining = autoLoadReadyAtRef.current - Date.now()
      if (remaining > 0) {
        if (deferredTimer === null) {
          deferredTimer = window.setTimeout(() => {
            deferredTimer = null
            maybeTrigger()
          }, remaining + 16)
        }
        return
      }
      if (
        canAutoFillViewportHistory({
          hasMore,
          loadingInitial,
          loadingOlder,
          olderError,
          itemCount,
          scrollHeight: viewport.scrollHeight,
          clientHeight: viewport.clientHeight,
          autoFilledPages: autoFillCountRef.current,
        })
      ) {
        autoFillCountRef.current += 1
        loadOlderRef.current()
        return
      }
      if (viewport.scrollHeight <= viewport.clientHeight + 48) return
      if (viewport.scrollTop > OLDER_PRELOAD_ROOT_MARGIN_PX + 80) return
      loadOlderRef.current()
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          maybeTrigger()
        }
      },
      {
        root: viewport,
        rootMargin: `${OLDER_PRELOAD_ROOT_MARGIN_PX}px 0px 0px 0px`,
        threshold: 0,
      }
    )
    observer.observe(sentinel)
    maybeTrigger()
    return () => {
      observer.disconnect()
      if (deferredTimer !== null) window.clearTimeout(deferredTimer)
    }
  }, [scopeKey, active, viewportNode, hasMore, loadingInitial, loadingOlder, olderError, itemCount, suppressInitialBottom])

  return {
    viewportRef,
    setViewportRef,
    viewportNode,
    olderSentinelRef,
    capturePrependAnchor,
    requestScrollToBottom,
    suspendAutoScrollForJump,
  }
}
