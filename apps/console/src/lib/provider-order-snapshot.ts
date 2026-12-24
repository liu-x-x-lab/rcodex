export interface ProviderSnapshotLike {
  id: string
  enabled: boolean
}

/**
 * 按 enabled 优先生成稳定的排序快照 ID 列表（已启用在前，同组内保留原相对顺序）。
 */
export function buildProviderOrderSnapshot(
  providers: ReadonlyArray<ProviderSnapshotLike>
): string[] {
  return [...providers]
    .sort((a, b) => Number(b.enabled) - Number(a.enabled))
    .map((item) => item.id)
}

/**
 * 将新生成的 providerId 列表插入现有快照首部并去重，原有卡片相对顺序保持冻结。
 */
export function prependProviderIdsToSnapshot(
  snapshotIds: ReadonlyArray<string>,
  newIds: ReadonlyArray<string>
): string[] {
  const normalizedNew: string[] = []
  const seen = new Set<string>()
  for (const id of newIds) {
    if (!id || seen.has(id)) continue
    seen.add(id)
    normalizedNew.push(id)
  }
  const rest: string[] = []
  for (const id of snapshotIds) {
    if (!id || seen.has(id)) continue
    seen.add(id)
    rest.push(id)
  }
  return [...normalizedNew, ...rest]
}

/**
 * 在保留已有快照相对顺序的前提下同步增删变化：
 * - 移除已删除的 ID；
 * - 若初始快照为空则重建；否则将未知新增 ID 保留在原位之外（默认追加末尾，新增入口可调用 prependProviderIdsToSnapshot 置顶）。
 */
export function mergeSnapshotWithProviders(
  snapshotIds: ReadonlyArray<string>,
  providers: ReadonlyArray<ProviderSnapshotLike>
): string[] {
  if (snapshotIds.length === 0) {
    return buildProviderOrderSnapshot(providers)
  }
  const validIds = new Set(providers.map((item) => item.id))
  const seen = new Set<string>()
  const next: string[] = []
  for (const id of snapshotIds) {
    if (!validIds.has(id) || seen.has(id)) continue
    seen.add(id)
    next.push(id)
  }
  for (const item of providers) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    next.push(item.id)
  }
  return next
}

/**
 * 严格按冻结快照顺序排列当前可见模型源；快照之外的兜底条目排在末尾。
 */
export function orderProvidersBySnapshot<T extends ProviderSnapshotLike>(
  providers: ReadonlyArray<T>,
  snapshotIds: ReadonlyArray<string>
): T[] {
  if (providers.length <= 1 || snapshotIds.length === 0) {
    return [...providers]
  }
  const rankById = new Map<string, number>()
  snapshotIds.forEach((id, index) => {
    rankById.set(id, index)
  })
  return [...providers].sort((a, b) => {
    const rankA = rankById.get(a.id)
    const rankB = rankById.get(b.id)
    if (rankA !== undefined && rankB !== undefined) return rankA - rankB
    if (rankA !== undefined) return -1
    if (rankB !== undefined) return 1
    return 0
  })
}

/**
 * 判定当前可见列表顺序是否与启停状态失步：
 * 1. 存在「已启用」Tab 停用后的灰态留驻卡片（graceRetainedIds）；
 * 2. 存在停用卡片排在已启用卡片之前。
 */
export function isProviderOrderDirty(
  visibleProviders: ReadonlyArray<ProviderSnapshotLike>,
  graceRetainedIds: Readonly<Record<string, boolean>>
): boolean {
  let seenDisabled = false
  for (const item of visibleProviders) {
    if (!item.enabled && graceRetainedIds[item.id]) {
      return true
    }
    if (!item.enabled) {
      seenDisabled = true
    } else if (seenDisabled) {
      return true
    }
  }
  return false
}
