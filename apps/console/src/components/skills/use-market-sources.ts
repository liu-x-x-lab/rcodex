import * as React from "react"
import { skillMarketplaceApi } from "@/lib/skill-marketplace-api"
import { sourceOptions, type MarketSource } from "@/lib/skill-marketplace-sources"

export function useMarketSources() {
  const [sources, setSources] = React.useState<MarketSource[]>([])
  const [limit, setLimit] = React.useState(16)
  const [error, setError] = React.useState("")
  const [open, setOpen] = React.useState(false)
  const [revision, changed] = React.useReducer(n => n + 1, 0)
  const [refreshing, setRefreshing] = React.useState(false)
  const [listingPending, setListingPending] = React.useState(false)
  const [sourcesPending, setSourcesPending] = React.useState(false)
  const [warming, setWarming] = React.useState(false)
  const [selected, select] = React.useState("")
  const options = React.useMemo(() => sourceOptions(sources), [sources])
  const failed = sources.filter(s => s.enabled && s.lastError)
  const syncing = warming || sources.some(s => s.enabled && s.syncing)

  React.useEffect(() => {
    const controller = new AbortController()
    setSourcesPending(true)
    void skillMarketplaceApi.sources.list(controller.signal).then(resp => {
      if (controller.signal.aborted) return
      setSources(resp.items)
      setLimit(resp.maxSources)
      setError("")
      setSelectedIfMissing(resp.items)
    }).catch(err => {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "同步失败")
    }).finally(() => {
      if (!controller.signal.aborted) setSourcesPending(false)
    })
    function setSelectedIfMissing(items: MarketSource[]) {
      select(prev => items.some(s => s.enabled && s.id === prev) ? prev : "")
    }
    return () => controller.abort()
  }, [revision, open])

  // 首屏先展示缓存，后台预热期间才刷新目录；等待两次请求结束再轮询，避免慢网下反复中断请求。
  const attempts = React.useRef(0)
  React.useEffect(() => {
    if (!syncing) { attempts.current = 0; return }
    if (listingPending || sourcesPending || attempts.current >= 36) return
    const timer = window.setTimeout(() => {
      attempts.current++
      changed()
    }, 5000)
    return () => window.clearTimeout(timer)
  }, [syncing, revision, listingPending, sourcesPending])

  async function refresh() {
    if (refreshing) return
    setRefreshing(true)
    try {
      await skillMarketplaceApi.sources.refreshAll()
      changed()
    } catch (err) {
      setError(err instanceof Error ? err.message : "同步失败")
    } finally {
      setRefreshing(false)
    }
  }
  return { sources, limit, error, failed, syncing, open, setOpen, selected, select, options, revision,
    changed, refresh, refreshing, setWarming, setListingPending }
}
