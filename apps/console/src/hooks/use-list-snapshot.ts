import * as React from "react"
import { failedList, initialList, loadedList } from "@/lib/list-snapshot"

export function useListSnapshot<T>(scope = "") {
  const [state, setState] = React.useState(() => initialList<T>(scope))
  const empty = React.useMemo(() => initialList<T>(scope), [scope])
  const resolve = React.useCallback((items: T[]) => setState(loadedList(scope, items)), [scope])
  const reject = React.useCallback((error: unknown) =>
    setState(prev => failedList(prev, scope, error)), [scope])
  const reset = React.useCallback(() => setState(initialList<T>(scope)), [scope])
  // 实时推送和本地编辑只修补数据，不能冒充一次成功的列表请求。
  const patch = React.useCallback((next: React.SetStateAction<T[]>) =>
    setState(prev => {
      if (prev.scope !== scope) return prev
      const data = typeof next === "function" ? next(prev.lastGoodData) : next
      return data === prev.lastGoodData ? prev : { ...prev, lastGoodData: data }
    }), [scope])
  return { ...(state.scope === scope ? state : empty), resolve, reject, reset, patch }
}
