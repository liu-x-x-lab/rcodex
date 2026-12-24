export function computeCenteredScrollTop({
  viewportScrollTop, viewportTop, viewportHeight, viewportScrollHeight, targetTop, targetHeight,
}: {
  viewportScrollTop: number
  viewportTop: number
  viewportHeight: number
  viewportScrollHeight: number
  targetTop: number
  targetHeight: number
}) {
  // 长消息优先露出发送人与开头，避免居中后只看到正文中段。
  const inset = targetHeight >= viewportHeight * 0.85 ? 24 : (viewportHeight - targetHeight) / 2
  const top = viewportScrollTop + targetTop - viewportTop - inset
  return Math.max(0, Math.min(top, viewportScrollHeight - viewportHeight))
}

export function isJumpAligned(currentScrollTop: number, desiredScrollTop: number, tolerancePx = 2) {
  return Math.abs(currentScrollTop - desiredScrollTop) <= tolerancePx
}

export function resolveHasMoreAfterAroundSeq(
  prevOldestSeq: number | undefined,
  incoming: readonly { seq: number }[],
  respHasMore: boolean | undefined,
  prevHasMore: boolean
) {
  // 只有覆盖原列表最早边界的分页结果才有权改写向上翻页状态。
  if (respHasMore === undefined || !incoming.length) return prevHasMore
  return prevOldestSeq === undefined || incoming.some((msg) => msg.seq <= prevOldestSeq)
    ? respHasMore
    : prevHasMore
}
