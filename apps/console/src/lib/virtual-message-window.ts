export const VIRTUAL_WINDOW_THRESHOLD = 80
export const VIRTUAL_WINDOW_OVERSCAN = 8
export const VIRTUAL_DEFAULT_ESTIMATE_PX = 148
export const VIRTUAL_ESTIMATE_MIN_PX = 80
export const VIRTUAL_ESTIMATE_MAX_PX = 480
export const VIRTUAL_TAIL_PIN_MARGIN_PX = 360
export const VIRTUAL_TOP_SPACER_GUARD_PX = 160
export const AUTO_FILL_VIEWPORT_MARGIN_PX = 120
export const MAX_AUTO_FILL_PAGES_PER_SCOPE = 4

export function canAutoFillViewportHistory(input: {
  hasMore: boolean
  loadingInitial: boolean
  loadingOlder: boolean
  olderError: boolean
  itemCount: number
  scrollHeight: number
  clientHeight: number
  autoFilledPages: number
  maxAutoFillPages?: number
}): boolean {
  const maxPages = input.maxAutoFillPages ?? MAX_AUTO_FILL_PAGES_PER_SCOPE
  return Boolean(
    input.hasMore &&
      !input.loadingInitial &&
      !input.loadingOlder &&
      !input.olderError &&
      input.itemCount > 0 &&
      input.clientHeight > 0 &&
      input.scrollHeight <= input.clientHeight + AUTO_FILL_VIEWPORT_MARGIN_PX &&
      input.autoFilledPages < maxPages
  )
}

/**
 * 基于当前会话/群已实测高度计算的滚动平均估算高度（限幅 80~480px），
 * 替代固定 148px 盲估，显著缩小长回复场景下未测条目的偏移误差。
 */
export function computeAdaptiveEstimatedHeight(
  measuredHeights: ReadonlyMap<string, number>,
  itemKeys?: readonly string[],
  fallback = VIRTUAL_DEFAULT_ESTIMATE_PX
): number {
  let sum = 0
  let count = 0
  if (itemKeys && itemKeys.length > 0) {
    for (let i = 0; i < itemKeys.length; i += 1) {
      const h = measuredHeights.get(itemKeys[i]!)
      if (typeof h === "number" && Number.isFinite(h) && h > 0) {
        sum += h
        count += 1
      }
    }
  } else {
    for (const h of measuredHeights.values()) {
      if (typeof h === "number" && Number.isFinite(h) && h > 0) {
        sum += h
        count += 1
      }
    }
  }
  if (count === 0) return fallback
  const avg = Math.round(sum / count)
  return Math.max(VIRTUAL_ESTIMATE_MIN_PX, Math.min(VIRTUAL_ESTIMATE_MAX_PX, avg))
}

export interface VirtualWindowOffsets {
  offsets: number[]
  heights: number[]
  totalHeight: number
}

export interface VirtualWindowParams {
  itemKeys: readonly string[]
  measuredHeights: ReadonlyMap<string, number>
  scrollTop: number
  viewportHeight: number
  gapPx: number
  overscan?: number
  threshold?: number
  estimatedItemHeight?: number
  /** 贴近底部或初始尾部视图时保持尾端直达真实末条，避免估算 bottomSpacer 影响粘底对齐。 */
  pinTail?: boolean
  /** 指定跳转目标键时强制把窗口锚定到该条目附近。 */
  pinnedKey?: string | null
  /** 历史前插发生当帧：前插新增条数，确保原首条锚点及上方新页同框挂载以便 DOM 精确对齐。 */
  prependRevealShift?: number
}

export interface VirtualWindowResult {
  virtualized: boolean
  startIndex: number
  endIndex: number
  topSpacerPx: number
  bottomSpacerPx: number
  totalHeight: number
  estimatedItemHeight: number
}

export function computePrefixOffsets(
  itemKeys: readonly string[],
  measuredHeights: ReadonlyMap<string, number>,
  gapPx: number,
  estimatedItemHeight?: number
): VirtualWindowOffsets {
  const count = itemKeys.length
  const fallbackEstimate =
    estimatedItemHeight ?? computeAdaptiveEstimatedHeight(measuredHeights, itemKeys)
  const offsets = new Array<number>(count)
  const heights = new Array<number>(count)
  let cursor = 0
  for (let i = 0; i < count; i += 1) {
    offsets[i] = cursor
    const raw = measuredHeights.get(itemKeys[i]!)
    const h =
      typeof raw === "number" && Number.isFinite(raw) && raw > 0
        ? raw
        : fallbackEstimate
    heights[i] = h
    cursor += h + (i < count - 1 ? gapPx : 0)
  }
  return { offsets, heights, totalHeight: cursor }
}

/**
 * 识别历史分页前插造成的整体键位右移（返回新增的前置条目数；尾部追加或切群返回 0）。
 */
export function detectPrependShift(
  prevKeys: readonly string[],
  nextKeys: readonly string[]
): number {
  if (prevKeys.length === 0 || nextKeys.length <= prevKeys.length) return 0
  const prevFirst = prevKeys[0]!
  if (nextKeys[0] === prevFirst) return 0
  const maxSearch = nextKeys.length - prevKeys.length
  for (let idx = 1; idx <= maxSearch; idx += 1) {
    if (nextKeys[idx] === prevFirst) {
      return idx
    }
  }
  return 0
}

/**
 * 计算前插新增条目对应的估算/实测增量高度（含 flex gap），仅供离屏估算与测试兼容参考。
 */
export function computePrependScrollDelta(
  nextKeys: readonly string[],
  shiftIndex: number,
  measuredHeights: ReadonlyMap<string, number>,
  gapPx: number,
  estimatedItemHeight?: number
): number {
  if (shiftIndex <= 0) return 0
  const fallbackEstimate =
    estimatedItemHeight ?? computeAdaptiveEstimatedHeight(measuredHeights, nextKeys)
  let sum = 0
  const bound = Math.min(shiftIndex, nextKeys.length)
  for (let i = 0; i < bound; i += 1) {
    const raw = measuredHeights.get(nextKeys[i]!)
    const h =
      typeof raw === "number" && Number.isFinite(raw) && raw > 0
        ? raw
        : fallbackEstimate
    sum += h + gapPx
  }
  return sum
}

/**
 * 估算指定索引滚入视口中央时的 scrollTop，供离屏消息跳转一键直达。
 */
export function estimateScrollTopForIndex(
  index: number,
  itemKeys: readonly string[],
  measuredHeights: ReadonlyMap<string, number>,
  viewportHeight: number,
  gapPx: number,
  estimatedItemHeight?: number
): number {
  if (itemKeys.length === 0 || index < 0) return 0
  const clampedIdx = Math.min(index, itemKeys.length - 1)
  const resolvedEstimate =
    estimatedItemHeight ?? computeAdaptiveEstimatedHeight(measuredHeights, itemKeys)
  const { offsets, heights, totalHeight } = computePrefixOffsets(
    itemKeys,
    measuredHeights,
    gapPx,
    resolvedEstimate
  )
  const itemTop = offsets[clampedIdx] ?? 0
  const itemHeight = heights[clampedIdx] ?? resolvedEstimate
  const effectiveViewport = viewportHeight > 0 ? viewportHeight : 720
  const centered = itemTop + itemHeight / 2 - effectiveViewport / 2
  const maxTop = Math.max(0, totalHeight - effectiveViewport)
  return Math.max(0, Math.min(maxTop, centered))
}

function findFirstIndexAtOrAfterY(
  offsets: readonly number[],
  heights: readonly number[],
  targetY: number
): number {
  let lo = 0
  let hi = offsets.length - 1
  let ans = offsets.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const bottom = offsets[mid]! + heights[mid]!
    if (bottom >= targetY) {
      ans = mid
      hi = mid - 1
    } else {
      lo = mid + 1
    }
  }
  return ans
}

/**
 * 计算动态高度虚拟渲染区间与精确 Flex Spacer 高度：
 * - 列表条目 <= threshold（默认 80）时不启用窗口化，保持全量零开销；
 * - 使用已测条目平均高（80~480px）替代固定估算，减少长对话漂移；
 * - 强制不变量：只要 startIndex > 0，则 topSpacerPx <= Math.max(0, effectiveScrollTop - 160)，
 *   杜绝顶部黑色占位块侵入可视视口造成上方纯黑空白。
 */
export function computeVirtualWindow(params: VirtualWindowParams): VirtualWindowResult {
  const {
    itemKeys,
    measuredHeights,
    scrollTop,
    viewportHeight,
    gapPx,
    overscan = VIRTUAL_WINDOW_OVERSCAN,
    threshold = VIRTUAL_WINDOW_THRESHOLD,
    estimatedItemHeight,
    pinTail = true,
    pinnedKey = null,
    prependRevealShift = 0,
  } = params

  const resolvedEstimate =
    estimatedItemHeight ?? computeAdaptiveEstimatedHeight(measuredHeights, itemKeys)

  const count = itemKeys.length
  if (count === 0) {
    return {
      virtualized: false,
      startIndex: 0,
      endIndex: -1,
      topSpacerPx: 0,
      bottomSpacerPx: 0,
      totalHeight: 0,
      estimatedItemHeight: resolvedEstimate,
    }
  }

  if (count <= threshold) {
    return {
      virtualized: false,
      startIndex: 0,
      endIndex: count - 1,
      topSpacerPx: 0,
      bottomSpacerPx: 0,
      totalHeight: 0,
      estimatedItemHeight: resolvedEstimate,
    }
  }

  const { offsets, heights, totalHeight } = computePrefixOffsets(
    itemKeys,
    measuredHeights,
    gapPx,
    resolvedEstimate
  )
  const effectiveViewport = viewportHeight > 0 ? viewportHeight : 800
  const maxScrollTop = Math.max(0, totalHeight - effectiveViewport)
  const effectiveScrollTop =
    viewportHeight <= 0 && pinTail
      ? maxScrollTop
      : Math.max(0, Math.min(maxScrollTop, scrollTop))

  const visibleBottom = effectiveScrollTop + effectiveViewport
  const visStart = findFirstIndexAtOrAfterY(offsets, heights, effectiveScrollTop)
  const visEnd = findFirstIndexAtOrAfterY(offsets, heights, visibleBottom)

  let startIndex = Math.max(0, visStart - overscan)
  let endIndex = Math.min(count - 1, visEnd + overscan)

  // 贴近底部浏览时保持尾部真实消息直达末条（bottomSpacer = 0），防止粘底回滚估算差。
  if (pinTail && visibleBottom >= totalHeight - VIRTUAL_TAIL_PIN_MARGIN_PX) {
    endIndex = count - 1
  }

  // 前插历史页当帧：确保原锚点（prependRevealShift 附近）与上方至少一整个视口的新历史同框挂载。
  if (prependRevealShift > 0 && prependRevealShift < count) {
    endIndex = Math.max(endIndex, Math.min(count - 1, prependRevealShift + overscan + 4))
    const anchorTopY = offsets[prependRevealShift] ?? 0
    const revealFromY = Math.max(0, anchorTopY - effectiveViewport * 1.25)
    const revealStartIdx = findFirstIndexAtOrAfterY(offsets, heights, revealFromY)
    startIndex = Math.min(startIndex, Math.max(0, revealStartIdx - 2))
  }

  if (pinnedKey) {
    const pinnedIdx = itemKeys.indexOf(pinnedKey)
    if (pinnedIdx >= 0 && (pinnedIdx < startIndex || pinnedIdx > endIndex)) {
      startIndex = Math.max(0, pinnedIdx - overscan)
      endIndex = Math.min(count - 1, pinnedIdx + overscan)
    }
  }

  // 高视口填满保护：当 [startIndex..endIndex] 累计高度仍不足 viewportHeight + 缓冲区时向更早左扩
  let coveredHeight =
    offsets[endIndex]! + heights[endIndex]! - offsets[startIndex]!
  const minRequiredCoverage =
    effectiveViewport + overscan * Math.min(resolvedEstimate, 120)
  while (
    coveredHeight < minRequiredCoverage &&
    (startIndex > 0 || endIndex < count - 1)
  ) {
    if (startIndex > 0) {
      startIndex -= 1
      coveredHeight += heights[startIndex]! + gapPx
    } else if (endIndex < count - 1) {
      endIndex += 1
      coveredHeight += heights[endIndex]! + gapPx
    }
  }

  // 数学硬保护：杜绝 topSpacer 侵入可视视口（确保 topSpacerPx <= Math.max(0, effectiveScrollTop - 160)）
  const maxAllowedTopSpacerPx = Math.max(0, effectiveScrollTop - VIRTUAL_TOP_SPACER_GUARD_PX)
  while (startIndex > 0) {
    const candidateTopSpacer = Math.max(0, offsets[startIndex]! - gapPx)
    if (candidateTopSpacer <= maxAllowedTopSpacerPx) {
      break
    }
    startIndex -= 1
  }

  const topSpacerPx =
    startIndex > 0 ? Math.max(0, offsets[startIndex]! - gapPx) : 0
  const bottomSpacerPx =
    endIndex < count - 1
      ? Math.max(0, totalHeight - (offsets[endIndex + 1] ?? totalHeight))
      : 0

  return {
    virtualized: true,
    startIndex,
    endIndex,
    topSpacerPx,
    bottomSpacerPx,
    totalHeight,
    estimatedItemHeight: resolvedEstimate,
  }
}
