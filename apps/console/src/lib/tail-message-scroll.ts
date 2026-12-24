export interface ViewportScrollMetrics {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
}

/** 仅当滚动容器已完成布局（宽高大于 0）时，才认为 scrollTop / scrollHeight 可信。 */
export function isScrollViewportLaidOut(
  metrics: Pick<ViewportScrollMetrics, "scrollHeight" | "clientHeight">
): boolean {
  return metrics.clientHeight > 0 && metrics.scrollHeight > 0
}

export function isViewportNearBottom(
  metrics: ViewportScrollMetrics,
  thresholdPx: number
): boolean {
  return metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight <= thresholdPx
}

/**
 * 判定滚动事件发生时是否应继续保持贴底状态：
 * - 若当前仍在阈值内，直接保持贴底；
 * - 若离底超出阈值，但 scrollTop 并未上移且 scrollHeight 明显增长
 *   （图片解码、代码块高亮、虚拟列表实测行高等异步撑高），不误判为用户主动上翻。
 */
export function resolveNearBottomOnScroll(input: {
  previousNearBottom: boolean
  previousScrollTop: number | null
  previousScrollHeight: number | null
  current: ViewportScrollMetrics
  thresholdPx: number
}): boolean {
  if (isViewportNearBottom(input.current, input.thresholdPx)) {
    return true
  }
  if (
    input.previousNearBottom &&
    input.previousScrollTop !== null &&
    input.previousScrollHeight !== null
  ) {
    const contentGrew = input.current.scrollHeight > input.previousScrollHeight + 1
    const scrolledUp = input.current.scrollTop < input.previousScrollTop - 2
    if (contentGrew && !scrolledUp) {
      return true
    }
  }
  return false
}

export type ActivationScrollAction =
  | { type: "none" }
  | { type: "scroll-to-bottom" }
  | { type: "restore-position"; scrollTop: number }

/**
 * 计算视图从保活隐藏态（display: none）切回可见态时的滚动恢复动作：
 * - 外部跳转优先，避免抢夺定位；
 * - 首屏滚底尚未执行时，留给首屏分支处理；
 * - 切走前贴近底部或存在待滚底意图时，切回直达最新底部（兼容浏览器重置 scrollTop 与后台新消息）；
 * - 切走前正在上翻历史时，仅在浏览器重置了 scrollTop 后恢复原阅读位置，不打断浏览。
 */
export function resolveActivationScrollAction(input: {
  suppressInitialBottom: boolean
  pendingInitialBottom: boolean
  pendingForceBottom: boolean
  wasNearBottom: boolean
  savedScrollTop: number | null
  currentScrollTop: number
  maxScrollTop: number
}): ActivationScrollAction {
  if (input.suppressInitialBottom || input.pendingInitialBottom) {
    return { type: "none" }
  }
  if (input.pendingForceBottom || input.wasNearBottom) {
    return { type: "scroll-to-bottom" }
  }
  if (input.savedScrollTop !== null && Number.isFinite(input.savedScrollTop)) {
    const clampedTarget = Math.max(0, Math.min(input.maxScrollTop, input.savedScrollTop))
    if (Math.abs(input.currentScrollTop - clampedTarget) > 1) {
      return { type: "restore-position", scrollTop: clampedTarget }
    }
  }
  return { type: "none" }
}
