export const HOT_KEEP_ALIVE_VIEWS = ["sessions", "botgroups", "taskbots"] as const
export type HotKeepAliveView = (typeof HOT_KEEP_ALIVE_VIEWS)[number]

export const MAX_HOT_KEEP_ALIVE_VIEWS = 2

const HOT_KEEP_ALIVE_SET = new Set<string>(HOT_KEEP_ALIVE_VIEWS)

export function isHotKeepAliveView(view: string): view is HotKeepAliveView {
  return HOT_KEEP_ALIVE_SET.has(view)
}

/**
 * 维护高频对话台（sessions / botgroups / taskbots）最近访问 LRU（上限 2 个）：
 * 切换到管理页时不淘汰最近访问的高频工作台；切换到新高频工作台时仅保留最近 2 个以控制 DOM 与内存驻留。
 */
export function updateHotViewLru(
  prevOrder: readonly HotKeepAliveView[],
  nextView: string,
  maxAlive = MAX_HOT_KEEP_ALIVE_VIEWS
): HotKeepAliveView[] {
  if (!isHotKeepAliveView(nextView)) {
    return [...prevOrder]
  }
  const filtered = prevOrder.filter((v) => v !== nextView)
  filtered.push(nextView)
  const cap = Math.max(1, maxAlive)
  return filtered.length > cap ? filtered.slice(filtered.length - cap) : filtered
}

/**
 * 分级判定视图是否挂载：
 * - 高频对话台：当前激活或位于 LRU<=2 队列内保持挂载；
 * - 其余管理页：仅在 activeView 命中时挂载，切走立即卸载释放 DOM 与局部定时器。
 */
export function shouldKeepViewMounted(
  view: string,
  activeView: string,
  hotViews: readonly HotKeepAliveView[]
): boolean {
  if (isHotKeepAliveView(view)) {
    return activeView === view || hotViews.includes(view)
  }
  return activeView === view
}
