export type ListSnapshot<T> = {
  scope: string
  lastGoodData: T[]
  hasLoadedOnce: boolean
  loadError: string
}

export function initialList<T>(scope = ""): ListSnapshot<T> {
  return { scope, lastGoodData: [], hasLoadedOnce: false, loadError: "" }
}

export function loadedList<T>(scope: string, items: T[]): ListSnapshot<T> {
  return { scope, lastGoodData: items, hasLoadedOnce: true, loadError: "" }
}

// 搜索条件和归档范围改变后，不能把上一范围的结果作为当前缓存。
export function failedList<T>(previous: ListSnapshot<T>, scope: string, error: unknown) {
  const current = previous.scope === scope ? previous : initialList<T>(scope)
  const timeout = error instanceof Error && /超时|timeout/i.test(error.name + error.message)
  const reason = timeout ? "连接超时" : "加载失败"
  return { ...current, loadError: reason + (current.lastGoodData.length
    ? "，当前显示上次同步内容" : "，未能获取列表") }
}
