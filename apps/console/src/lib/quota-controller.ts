import type {
  QuotaSummaryItem,
  QuotaSummaryResponse,
  QuotaSummaryCursor,
  QuotaTarget,
} from "./platform-api.ts"
import {
  getQuotaAccountId,
  getQuotaCacheState,
  getQuotaItemKey,
  mergeQuotaItems,
  startQuotaRefresh,
} from "./quota-summary.ts"

type Read = (
  refresh: boolean,
  signal: AbortSignal,
  cursor?: QuotaSummaryCursor,
  target?: QuotaTarget
) => Promise<QuotaSummaryResponse>
interface Summary {
  items: QuotaSummaryItem[] | null
  starting: boolean
  loading: boolean
  error: string
  deadlines: ReadonlyMap<string, number>
}

function settled(item: QuotaSummaryItem): QuotaSummaryItem {
  if (!getQuotaCacheState(item).refreshing) return item
  return {
    ...item,
    refreshing: false,
    snapshot: item.snapshot && { ...item.snapshot, refreshing: false },
    antigravity: item.antigravity && { ...item.antigravity, refreshing: false },
  }
}

export function canRefreshAccount(item: QuotaSummaryItem) {
  return (
    (item.kind === "rate-limits" || item.kind === "antigravity") &&
    item.supportsAccountRefresh === true &&
    item.loggedIn !== false &&
    item.antigravity?.loggedIn !== false &&
    !!item.providerId &&
    !!getQuotaAccountId(item)
  )
}

export function createQuotaController(read: Read, nodeSignal?: AbortSignal, providerId = "") {
  let state: Summary = {
    items: null,
    starting: false,
    loading: false,
    error: "",
    deadlines: new Map(),
  }
  const listeners = new Set<() => void>()
  let full: AbortController | undefined
  let lastLoadAt = 0
  // 已完成的单行也保留所有权，直到下一次全量查询，避免旧批次的末帧覆盖重试结果。
  const rows = new Map<string, AbortController>()
  function publish(change: Partial<Summary>) {
    state = { ...state, ...change }
    listeners.forEach((listener) => listener())
  }
  function stop() {
    nodeSignal?.removeEventListener("abort", stop)
    full?.abort()
    full = undefined
    rows.forEach((row) => row.abort())
    rows.clear()
  }
  function load(refresh = false, bypassThrottle = false) {
    if (!bypassThrottle && !refresh && Date.now() - lastLoadAt < 5 * 60 * 1000) return
    stop()
    if (nodeSignal?.aborted) return
    nodeSignal?.addEventListener("abort", stop)
    full = new AbortController()
    publish({ starting: true, loading: true, error: "" })
    startQuotaRefresh(
      refresh,
      full.signal,
      read,
      (items, pending, response) => {
        const old = new Map(
          state.items?.map((item) => [getQuotaItemKey(item), item])
        )
        const deadlines = new Map<string, number>()
        const scoped = providerId ? items.filter(item => item.providerId === providerId) : items
        const merged = mergeQuotaItems(state.items, scoped).map((item) => {
          const key = getQuotaItemKey(item)
          const existing = old.get(key)
          const owned = rows.has(key) && existing && item.loggedIn !== false
          const deadline = state.deadlines.get(key) ?? 0
          if (deadline > Date.now()) deadlines.set(key, deadline)
          if (owned) return existing
          if (item.retryAfterMs && item.retryAfterMs > 0)
            deadlines.set(key, Date.now() + item.retryAfterMs)
          const supported = response.supportsAccountRefresh === true
          return {
            ...(pending ? item : settled(item)),
            supportsAccountRefresh: supported,
          }
        })
        if (!pending) lastLoadAt = Date.now()
        publish({ items: merged, deadlines, loading: pending, starting: false })
      },
      (error) =>
        publish({
          starting: false,
          loading: false,
          error,
          items:
            state.items?.map((item) =>
              rows.has(getQuotaItemKey(item)) ? item : settled(item)
            ) ?? null,
        })
    )
  }
  function refreshAccount(requested: QuotaSummaryItem) {
    const key = getQuotaItemKey(requested)
    const current = state.items?.find((item) => getQuotaItemKey(item) === key)
    if (
      !full ||
      state.starting ||
      !current ||
      !canRefreshAccount(current) ||
      getQuotaCacheState(current).refreshing ||
      (state.deadlines.get(key) ?? 0) > Date.now()
    )
      return
    const original = current
    const target = {
      providerId: current.providerId,
      accountId: getQuotaAccountId(current)!,
    }
    rows.get(key)?.abort()
    const row = new AbortController()
    rows.set(key, row)
    function replace(item: QuotaSummaryItem, retryAfterMs?: number) {
      const deadlines = new Map(state.deadlines)
      if (retryAfterMs && retryAfterMs > 0)
        deadlines.set(key, Date.now() + retryAfterMs)
      else deadlines.delete(key)
      publish({
        deadlines,
        items:
          state.items?.map((old) =>
            getQuotaItemKey(old) === key ? item : old
          ) ?? null,
      })
    }
    function fail(error: string, retryAfterMs?: number) {
      replace({ ...settled(original), error, stale: true }, retryAfterMs)
    }
    replace({
      ...current,
      refreshing: true,
      error: undefined,
      snapshot: current.snapshot && { ...current.snapshot, error: undefined },
    })
    startQuotaRefresh(
      true,
      row.signal,
      (force, signal, cursor) => read(force, signal, cursor, target),
      (items, pending, response) => {
        const next = items.find(
          (item) =>
            item.providerId === target.providerId &&
            getQuotaAccountId(item) === target.accountId
        )
        // 首帧可能只有批次游标，等目标账号出现后再合并。
        if (!next && pending && !items.length) return
        if (!next || next.kind !== original.kind) {
          row.abort()
          fail("刷新额度失败，请稍后重试")
          return
        }
        const [updated] = mergeQuotaItems(
          [current],
          [{ ...next, refreshing: pending }]
        )
        replace(
          {
            ...settled(updated),
            refreshing: pending,
            supportsAccountRefresh: response.supportsAccountRefresh === true,
          },
          next.retryAfterMs ?? response.retryAfterMs
        )
      },
      fail
    )
  }
  function reset(targetProviderId: string) {
    if (!targetProviderId || (providerId && providerId !== targetProviderId)) return
    const active = Boolean(full)
    const prefix = `${encodeURIComponent(targetProviderId)}:`
    const deadlines = new Map(state.deadlines)
    for (const key of deadlines.keys()) {
      if (key.startsWith(prefix)) deadlines.delete(key)
    }
    const items = state.items
      ? state.items.filter((item) => item.providerId !== targetProviderId)
      : null
    lastLoadAt = 0
    // 先清理旧账号条目与倒计时再中止旧请求，避免新账号失败时 mergeQuotaItems 合并回旧窗口。
    publish({
      items,
      deadlines,
      ...(active ? {} : { starting: false, loading: false }),
    })
    stop()
    if (active && !nodeSignal?.aborted) load(false, true)
  }
  return {
    start: () => load(false, true),
    load: (refresh = false) => {
      if (full) load(refresh, refresh)
    },
    refreshAccount,
    reset,
    stop,
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
