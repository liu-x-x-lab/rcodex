import { useState, useEffect } from "react"
import { marketApi, type Mine, type Kind } from "@/lib/market-api"
export type Source = "builtin" | "custom" | "community" | "mine"
export function useMarket(
  active: boolean,
  kind: Kind,
  source: Source,
  category: string,
  q: string
) {
  const [mine, setMine] = useState<Mine>()
  const [offline, fail] = useState(false)
  const [count, setCount] = useState<number>()
  const [revision, bump] = useState(0)
  const [sort, sortBy] = useState("popular")
  const [reading, loading] = useState(false)
  const [pending, wait] = useState(false)
  const [target, publish] = useState("")
  const remote = source === "community" || source === "mine"
  const params = new URLSearchParams({ kind, sort, limit: "20" })
  if (category !== "all") params.set("category", category)
  if (q) params.set("q", q)
  const [freshQuery, setFreshQuery] = useState("")
  const fingerprint = params.toString()
  if (freshQuery === fingerprint) params.set("refresh", "1")
  const query = params.toString()
  function refresh() {
    setFreshQuery(source === "community" ? fingerprint : "")
    bump((n) => n + 1)
  }
  // 社区摘要与本地列表独立加载，社区离线时不阻塞本地操作。
  useEffect(() => {
    if (!active) return
    const c = new AbortController()
    wait(true)
    fail(false)
    void marketApi
      .mine(c.signal)
      .then((data) => {
        if (!c.signal.aborted) setMine(data)
      })
      .catch(() => {
        if (!c.signal.aborted) {
          fail(true)
          setMine(undefined)
        }
      })
      .finally(() => {
        if (!c.signal.aborted) wait(false)
      })
    return () => c.abort()
  }, [active, revision])
  useEffect(() => {
    if (!active) return
    const c = new AbortController()
    setCount(undefined)
    const qs = new URLSearchParams({ kind, limit: "1" })
    if (revision) qs.set("refresh", "1")
    void marketApi
      .list(qs, c.signal)
      .then((data) => {
        if (!c.signal.aborted) setCount(data.total)
      })
      .catch(() => {})
    return () => c.abort()
  }, [active, kind, revision])
  const items = mine?.items.filter((a) => a.kind === kind) ?? []
  const bySource = new Map(items.map((a) => [a.sourceLocalId, a]))
  return {
    mine,
    offline,
    count,
    items,
    remote,
    refresh,
    sort,
    sortBy,
    reading: source === "mine" ? pending : reading,
    loading,
    target,
    publish,
    query,
    key: [source, query, revision].join(":"),
    existing: (id: string) => bySource.get(id),
  }
}
