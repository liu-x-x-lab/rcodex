import * as React from "react"
import { gatewayApi } from "./gateway-api.ts"
import { platformApi, type ProviderConfigItem } from "./platform-api.ts"
import { getActiveRemoteNode, subscribeRemoteNodeSelection } from "./remote-node-selection.ts"
import type { SessionModelCatalogProvider } from "./session-model-selection.ts"

export const PROVIDER_CATALOG_TTL_MS = 15_000
export const PROVIDER_CATALOG_FOCUS_THROTTLE_MS = 3_000
export const PROVIDER_CATALOG_CHANNEL_NAME = "rcodex:provider-catalog-sync"

export interface ModelCatalogState {
  catalog: SessionModelCatalogProvider[]
  loaded: boolean
  loading: boolean
  dirty: boolean
}

export interface ProviderListState {
  providers: ProviderConfigItem[]
  loaded: boolean
  loading: boolean
  dirty: boolean
}

export interface RemoteNodeSnapshot {
  id: string
  epoch: number
  signal?: AbortSignal
}

export interface BroadcastChannelLike {
  onmessage: ((event: { data?: unknown }) => void) | null
  postMessage: (message: unknown) => void
  close?: () => void
}

export interface EventTargetLike {
  addEventListener: (type: string, listener: () => void) => void
  removeEventListener: (type: string, listener: () => void) => void
}

export interface DocumentVisibilityLike extends EventTargetLike {
  visibilityState?: string
}

export interface ProviderCatalogStoreDeps {
  fetchCatalog?: (signal?: AbortSignal) => Promise<SessionModelCatalogProvider[]>
  fetchProviders?: (signal?: AbortSignal) => Promise<ProviderConfigItem[]>
  getActiveRemoteNode?: () => RemoteNodeSnapshot
  subscribeRemoteNodeSelection?: (listener: () => void) => () => void
  now?: () => number
  createChannel?: (name: string) => BroadcastChannelLike | null
  windowTarget?: EventTargetLike | null
  documentTarget?: DocumentVisibilityLike | null
  ttlMs?: number
  focusThrottleMs?: number
}

interface SliceSnapshot<T> {
  items: T[]
  loaded: boolean
  loading: boolean
  dirty: boolean
}

interface InFlightRequest<T> {
  promise: Promise<T[]>
  nodeEpoch: number
  mutationEpoch: number
  forced: boolean
}

interface InternalSlice<T> {
  getSnapshot: () => SliceSnapshot<T>
  subscribe: (listener: () => void) => () => void
  hasListeners: () => boolean
  isStale: () => boolean
  shouldRefreshOnFocus: (minAgeMs: number) => boolean
  fetch: (force?: boolean) => Promise<T[]>
  refreshIfStale: () => Promise<T[]>
  markDirty: (refetch?: boolean) => void
  resetForNodeSwitch: () => void
}

function defaultCreateBroadcastChannel(name: string): BroadcastChannelLike | null {
  if (typeof globalThis.BroadcastChannel !== "function") return null
  try {
    const channel = new globalThis.BroadcastChannel(name)
    // 在 Node 测试环境释放广播句柄引用计数，避免阻塞进程退出
    ;(channel as unknown as { unref?: () => void }).unref?.()
    return {
      get onmessage() {
        return channel.onmessage as ((event: { data?: unknown }) => void) | null
      },
      set onmessage(handler) {
        channel.onmessage = handler as typeof channel.onmessage
      },
      postMessage(message) {
        channel.postMessage(message)
      },
      close() {
        channel.close()
      },
    }
  } catch {
    return null
  }
}

export function createProviderCatalogStore(deps: ProviderCatalogStoreDeps = {}) {
  const fetchCatalogRemote =
    deps.fetchCatalog ??
    (async () => {
      const summary = await gatewayApi.summary()
      const models = (summary as { models?: { providers?: SessionModelCatalogProvider[] } })?.models
      return Array.isArray(models?.providers) ? models.providers : []
    })

  const fetchProvidersRemote =
    deps.fetchProviders ??
    (async () => {
      const resp = await platformApi.listProviders()
      return Array.isArray(resp?.providers) ? resp.providers : []
    })

  const readActiveNode = deps.getActiveRemoteNode ?? getActiveRemoteNode
  const onNodeSelectionChange = deps.subscribeRemoteNodeSelection ?? subscribeRemoteNodeSelection
  const now = deps.now ?? (() => Date.now())
  const ttlMs = deps.ttlMs ?? PROVIDER_CATALOG_TTL_MS
  const focusThrottleMs = deps.focusThrottleMs ?? PROVIDER_CATALOG_FOCUS_THROTTLE_MS
  const windowTarget =
    deps.windowTarget !== undefined
      ? deps.windowTarget
      : typeof globalThis.window !== "undefined"
        ? globalThis.window
        : null
  const documentTarget =
    deps.documentTarget !== undefined
      ? deps.documentTarget
      : typeof globalThis.document !== "undefined"
        ? globalThis.document
        : null
  const createChannel = deps.createChannel ?? defaultCreateBroadcastChannel
  const instanceId = `${Math.random().toString(36).slice(2)}-${now()}`

  function createSlice<T>(fetcher: (signal?: AbortSignal) => Promise<T[]>): InternalSlice<T> {
    let snapshot: SliceSnapshot<T> = {
      items: [],
      loaded: false,
      loading: false,
      dirty: false,
    }
    let loadedAt: number | null = null
    let mutationEpoch = 0
    let inFlight: InFlightRequest<T> | null = null
    const listeners = new Set<() => void>()

    function notify() {
      listeners.forEach((listener) => listener())
    }

    function updateSnapshot(next: SliceSnapshot<T>) {
      if (
        snapshot.items === next.items &&
        snapshot.loaded === next.loaded &&
        snapshot.loading === next.loading &&
        snapshot.dirty === next.dirty
      ) {
        return
      }
      snapshot = next
      notify()
    }

    function isExpired() {
      return loadedAt === null || now() - loadedAt >= ttlMs
    }

    function isStale() {
      return !snapshot.loaded || snapshot.dirty || isExpired()
    }

    function shouldRefreshOnFocus(minAgeMs: number) {
      if (listeners.size === 0 || !snapshot.loaded) return false
      if (snapshot.dirty) return true
      return loadedAt === null || now() - loadedAt >= minAgeMs
    }

    function fetch(force = false): Promise<T[]> {
      if (!force && snapshot.loaded && !snapshot.dirty && !isExpired()) {
        return Promise.resolve(snapshot.items)
      }
      const activeNode = readActiveNode()
      if (
        inFlight &&
        inFlight.nodeEpoch === activeNode.epoch &&
        inFlight.mutationEpoch === mutationEpoch &&
        (!force || inFlight.forced)
      ) {
        return inFlight.promise
      }

      const expectedNodeEpoch = activeNode.epoch
      const expectedSignal = activeNode.signal
      const expectedMutationEpoch = mutationEpoch

      if (!snapshot.loading) {
        updateSnapshot({ ...snapshot, loading: true })
      }

      const entry: InFlightRequest<T> = {
        nodeEpoch: expectedNodeEpoch,
        mutationEpoch: expectedMutationEpoch,
        forced: force,
        promise: Promise.resolve([]),
      }

      const request: Promise<T[]> = fetcher(expectedSignal)
        .then((items): T[] | Promise<T[]> => {
          const currentNode = readActiveNode()
          if (expectedSignal?.aborted || currentNode.epoch !== expectedNodeEpoch) {
            return [] as T[]
          }
          if (expectedMutationEpoch !== mutationEpoch) {
            // 请求飞行期间发生写入或跨页签标脏，丢弃旧响应，复用最新飞行请求（若有）
            if (
              inFlight &&
              inFlight.promise !== request &&
              inFlight.nodeEpoch === expectedNodeEpoch &&
              inFlight.mutationEpoch === mutationEpoch
            ) {
              return inFlight.promise
            }
            return snapshot.items
          }
          loadedAt = now()
          updateSnapshot({
            items,
            loaded: true,
            loading: false,
            dirty: false,
          })
          return items
        })
        .catch(() => {
          const currentNode = readActiveNode()
          if (expectedSignal?.aborted || currentNode.epoch !== expectedNodeEpoch) {
            return [] as T[]
          }
          if (expectedMutationEpoch === mutationEpoch && snapshot.loading) {
            updateSnapshot({ ...snapshot, loading: false })
          }
          return snapshot.items
        })
        .finally(() => {
          if (inFlight === entry) {
            inFlight = null
          }
        })

      entry.promise = request
      inFlight = entry
      return request
    }

    return {
      getSnapshot: () => snapshot,
      subscribe(listener) {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
      hasListeners: () => listeners.size > 0,
      isStale,
      shouldRefreshOnFocus,
      fetch,
      refreshIfStale: () => (isStale() ? fetch(true) : Promise.resolve(snapshot.items)),
      markDirty(refetch = true) {
        mutationEpoch += 1
        inFlight = null
        updateSnapshot({ ...snapshot, dirty: true })
        if (refetch && listeners.size > 0) {
          void fetch(true)
        }
      },
      resetForNodeSwitch() {
        mutationEpoch += 1
        inFlight = null
        loadedAt = null
        updateSnapshot({
          items: [],
          loaded: false,
          loading: false,
          dirty: false,
        })
        if (listeners.size > 0) {
          void fetch(true)
        }
      },
    }
  }

  const catalogSlice = createSlice<SessionModelCatalogProvider>(fetchCatalogRemote)
  const providersSlice = createSlice<ProviderConfigItem>(fetchProvidersRemote)

  let cachedCatalogState: ModelCatalogState = {
    catalog: catalogSlice.getSnapshot().items,
    loaded: false,
    loading: false,
    dirty: false,
  }
  function getModelCatalogStateSnapshot(): ModelCatalogState {
    const snap = catalogSlice.getSnapshot()
    if (
      cachedCatalogState.catalog !== snap.items ||
      cachedCatalogState.loaded !== snap.loaded ||
      cachedCatalogState.loading !== snap.loading ||
      cachedCatalogState.dirty !== snap.dirty
    ) {
      cachedCatalogState = {
        catalog: snap.items,
        loaded: snap.loaded,
        loading: snap.loading,
        dirty: snap.dirty,
      }
    }
    return cachedCatalogState
  }

  let cachedProviderState: ProviderListState = {
    providers: providersSlice.getSnapshot().items,
    loaded: false,
    loading: false,
    dirty: false,
  }
  function getProviderListStateSnapshot(): ProviderListState {
    const snap = providersSlice.getSnapshot()
    if (
      cachedProviderState.providers !== snap.items ||
      cachedProviderState.loaded !== snap.loaded ||
      cachedProviderState.loading !== snap.loading ||
      cachedProviderState.dirty !== snap.dirty
    ) {
      cachedProviderState = {
        providers: snap.items,
        loaded: snap.loaded,
        loading: snap.loading,
        dirty: snap.dirty,
      }
    }
    return cachedProviderState
  }

  const channel = createChannel(PROVIDER_CATALOG_CHANNEL_NAME)
  if (channel) {
    channel.onmessage = (event) => {
      const data = event?.data as { type?: string; nodeId?: string; senderId?: string } | null
      if (!data || data.type !== "invalidate" || data.senderId === instanceId) return
      if (data.nodeId && data.nodeId !== readActiveNode().id) return
      invalidateProviderCatalog({ broadcast: false, refetch: true })
    }
  }

  function invalidateProviderCatalog(options?: { broadcast?: boolean; refetch?: boolean }): void {
    const shouldRefetch = options?.refetch !== false
    const shouldBroadcast = options?.broadcast !== false
    catalogSlice.markDirty(shouldRefetch)
    providersSlice.markDirty(shouldRefetch)
    if (shouldBroadcast && channel) {
      try {
        channel.postMessage({
          type: "invalidate",
          nodeId: readActiveNode().id,
          senderId: instanceId,
          at: now(),
        })
      } catch {
        // 忽略跨页签通道关闭后的投递异常
      }
    }
  }

  let lastFocusRefreshAt = -Infinity
  function handleForegroundReturn() {
    if (documentTarget && documentTarget.visibilityState && documentTarget.visibilityState !== "visible") {
      return
    }
    const ts = now()
    if (ts - lastFocusRefreshAt < focusThrottleMs) return
    const needCatalog = catalogSlice.shouldRefreshOnFocus(focusThrottleMs)
    const needProviders = providersSlice.shouldRefreshOnFocus(focusThrottleMs)
    if (!needCatalog && !needProviders) return
    lastFocusRefreshAt = ts
    if (needCatalog) void catalogSlice.fetch(true)
    if (needProviders) void providersSlice.fetch(true)
  }

  windowTarget?.addEventListener("focus", handleForegroundReturn)
  documentTarget?.addEventListener("visibilitychange", handleForegroundReturn)

  const unsubscribeNode = onNodeSelectionChange(() => {
    lastFocusRefreshAt = -Infinity
    catalogSlice.resetForNodeSwitch()
    providersSlice.resetForNodeSwitch()
  })

  function dispose() {
    unsubscribeNode()
    windowTarget?.removeEventListener("focus", handleForegroundReturn)
    documentTarget?.removeEventListener("visibilitychange", handleForegroundReturn)
    if (channel) {
      channel.onmessage = null
      channel.close?.()
    }
  }

  return {
    fetchModelCatalog: (force = false) => catalogSlice.fetch(force),
    fetchProviderList: (force = false) => providersSlice.fetch(force),
    refreshModelCatalogIfStale: () => catalogSlice.refreshIfStale(),
    refreshProviderListIfStale: () => providersSlice.refreshIfStale(),
    invalidateProviderCatalog,
    getModelCatalogState: getModelCatalogStateSnapshot,
    getProviderListState: getProviderListStateSnapshot,
    subscribeModelCatalog: catalogSlice.subscribe,
    subscribeProviderList: providersSlice.subscribe,
    dispose,
  }
}

export const defaultProviderCatalogStore = createProviderCatalogStore()

export function fetchModelCatalog(force = false): Promise<SessionModelCatalogProvider[]> {
  return defaultProviderCatalogStore.fetchModelCatalog(force)
}

export function fetchProviderList(force = false): Promise<ProviderConfigItem[]> {
  return defaultProviderCatalogStore.fetchProviderList(force)
}

export function refreshModelCatalogIfStale(): Promise<SessionModelCatalogProvider[]> {
  return defaultProviderCatalogStore.refreshModelCatalogIfStale()
}

export function invalidateProviderCatalog(options?: {
  broadcast?: boolean
  refetch?: boolean
}): void {
  defaultProviderCatalogStore.invalidateProviderCatalog(options)
}

export function useModelCatalogState(): ModelCatalogState {
  const state = React.useSyncExternalStore(
    defaultProviderCatalogStore.subscribeModelCatalog,
    defaultProviderCatalogStore.getModelCatalogState,
    defaultProviderCatalogStore.getModelCatalogState
  )
  React.useEffect(() => {
    void defaultProviderCatalogStore.refreshModelCatalogIfStale()
  }, [])
  return state
}

export function useModelCatalog(): SessionModelCatalogProvider[] {
  return useModelCatalogState().catalog
}

export function useProviderListState(): ProviderListState {
  const state = React.useSyncExternalStore(
    defaultProviderCatalogStore.subscribeProviderList,
    defaultProviderCatalogStore.getProviderListState,
    defaultProviderCatalogStore.getProviderListState
  )
  React.useEffect(() => {
    void defaultProviderCatalogStore.refreshProviderListIfStale()
  }, [])
  return state
}

export function useProviderList(): ProviderConfigItem[] {
  return useProviderListState().providers
}
