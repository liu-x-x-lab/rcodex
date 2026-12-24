import * as React from "react"
import { useRequestEpoch } from "@/hooks/use-request-epoch"
import { consoleRealtime } from "@/lib/console-realtime"
import {
  resolveAdaptivePollIntervalMs,
  WS_CONNECTED_FALLBACK_POLL_MS,
  WS_DISCONNECTED_SUMMARY_POLL_MS,
} from "@/lib/polling-policy"
import { remoteNodesApi, type RemoteNodeSummary } from "@/lib/remote-nodes-api"

interface RemoteNodesState {
  nodes: RemoteNodeSummary[]
  loadFailed: boolean
  refresh: () => Promise<void>
}

const RemoteNodesContext = React.createContext<RemoteNodesState>({ nodes: [], loadFailed: false, refresh: async () => {} })

export function RemoteNodesProvider({ children }: { children: React.ReactNode }) {
  const [nodes, setNodes] = React.useState<RemoteNodeSummary[]>([])
  const [loadFailed, setLoadFailed] = React.useState(false)
  const [realtimeStatus, setRealtimeStatus] = React.useState(() => consoleRealtime.getStatus())
  const epoch = useRequestEpoch()
  const refresh = React.useCallback(async () => {
    const request = epoch.begin()
    try {
      const list = await remoteNodesApi.list(request.signal)
      if (request.isCurrent()) {
        setNodes(list)
        setLoadFailed(false)
      }
    } catch {
      if (request.isCurrent()) setLoadFailed(true)
    }
  }, [epoch])

  React.useEffect(() => {
    return consoleRealtime.subscribeStatus(setRealtimeStatus)
  }, [])

  React.useEffect(() => {
    let timer: number | null = null
    const stopTimer = () => {
      if (timer !== null) {
        window.clearInterval(timer)
        timer = null
      }
    }
    const syncTimer = (refreshNow: boolean) => {
      stopTimer()
      const intervalMs = resolveAdaptivePollIntervalMs({
        wsConnected: realtimeStatus === "connected",
        hidden: document.hidden,
        connectedMs: WS_CONNECTED_FALLBACK_POLL_MS,
        disconnectedMs: WS_DISCONNECTED_SUMMARY_POLL_MS,
      })
      if (intervalMs === null) return
      if (refreshNow) void refresh()
      timer = window.setInterval(() => {
        if (!document.hidden) void refresh()
      }, intervalMs)
    }
    const onVisibility = () => {
      syncTimer(!document.hidden)
    }
    syncTimer(true)
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      stopTimer()
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [refresh, realtimeStatus])

  return <RemoteNodesContext.Provider value={{ nodes, loadFailed, refresh }}>{children}</RemoteNodesContext.Provider>
}

export function useRemoteNodes(): RemoteNodesState {
  return React.useContext(RemoteNodesContext)
}
