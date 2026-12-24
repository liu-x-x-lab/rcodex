import * as React from "react"
import { computerUseApi, type ComputerUseApi } from "../lib/computer-use-api.ts"
import {
  isComputerUseAvailable,
  type ComputerUseCapabilities,
} from "../lib/computer-use-protocol.ts"
import {
  consoleRealtime,
  type ConsoleRealtimeStatus,
} from "../lib/console-realtime.ts"
import { GatewayApiError } from "../lib/gateway-api.ts"
import { useActiveRemoteNode } from "../lib/remote-nodes-api.ts"

export type ComputerUseCapabilityStatus =
  | "unknown"
  | "available"
  | "disabled"
  | "retrying"

export const DEFAULT_CAPABILITY_RETRY_DELAYS_MS = [
  2_000, 5_000, 10_000, 20_000,
] as const

export interface UseComputerUseCapabilitiesOptions {
  active?: boolean
  api?: Pick<ComputerUseApi, "capabilities">
  nodeEpoch?: number
  subscribeRealtimeStatus?: (
    listener: (status: ConsoleRealtimeStatus) => void
  ) => () => void
  retryDelaysMs?: readonly number[]
  reconnectDebounceMs?: number
}

/** 稳态浏览器能力探测：显式关闭即静默停止，瞬断按有限退避重试，WS 重连自动复检。 */
export function useComputerUseCapabilities(
  options: UseComputerUseCapabilitiesOptions = {}
) {
  const active = options.active ?? true
  const api = options.api ?? computerUseApi
  const remoteNode = useActiveRemoteNode()
  const nodeEpoch = options.nodeEpoch ?? remoteNode.epoch
  const subscribeRef = React.useRef(options.subscribeRealtimeStatus)
  const retryDelaysRef = React.useRef(
    options.retryDelaysMs ?? DEFAULT_CAPABILITY_RETRY_DELAYS_MS
  )
  React.useLayoutEffect(() => {
    subscribeRef.current = options.subscribeRealtimeStatus
    retryDelaysRef.current =
      options.retryDelaysMs ?? DEFAULT_CAPABILITY_RETRY_DELAYS_MS
  })
  const reconnectDebounceMs = options.reconnectDebounceMs ?? 1_000

  const [status, setStatus] =
    React.useState<ComputerUseCapabilityStatus>("unknown")
  const [capabilities, setCapabilities] =
    React.useState<ComputerUseCapabilities | null>(null)
  const [probeNonce, setProbeNonce] = React.useState(0)
  const statusRef = React.useRef<ComputerUseCapabilityStatus>("unknown")

  const updateStatus = React.useCallback(
    (next: ComputerUseCapabilityStatus) => {
      statusRef.current = next
      setStatus(next)
    },
    []
  )

  React.useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    let inFlight = false
    let retryIndex = 0
    let prevRealtimeStatus: ConsoleRealtimeStatus | null = null

    const clearRetryTimer = () => {
      if (retryTimer !== null) {
        clearTimeout(retryTimer)
        retryTimer = null
      }
    }
    const clearReconnectTimer = () => {
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer)
        reconnectTimer = null
      }
    }

    updateStatus("unknown")
    setCapabilities(null)

    const probe = async () => {
      if (controller.signal.aborted || inFlight) return
      clearRetryTimer()
      inFlight = true
      try {
        const value = await api.capabilities(controller.signal)
        if (controller.signal.aborted) return
        setCapabilities(value)
        if (isComputerUseAvailable(value)) {
          retryIndex = 0
          updateStatus("available")
        } else {
          retryIndex = 0
          updateStatus("disabled")
        }
      } catch (error) {
        if (controller.signal.aborted) return
        if (
          error instanceof GatewayApiError &&
          (error.status === 401 ||
            error.status === 404 ||
            error.code === "COMPUTER_USE_UNAVAILABLE")
        ) {
          setCapabilities({ available: false })
          updateStatus("disabled")
          return
        }
        updateStatus("retrying")
        const delays = retryDelaysRef.current
        if (retryIndex < delays.length) {
          const delay = delays[retryIndex] ?? 20_000
          retryIndex += 1
          retryTimer = setTimeout(() => {
            retryTimer = null
            void probe()
          }, delay)
        }
      } finally {
        inFlight = false
      }
    }

    void probe()

    const subscribe =
      subscribeRef.current ??
      ((listener: (status: ConsoleRealtimeStatus) => void) =>
        consoleRealtime.subscribeStatus(listener))
    const unsubscribe = subscribe((nextStatus) => {
      const wasOffline =
        prevRealtimeStatus === "reconnecting" ||
        prevRealtimeStatus === "disconnected"
      prevRealtimeStatus = nextStatus
      if (wasOffline && nextStatus === "connected" && statusRef.current !== "available") {
        clearReconnectTimer()
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null
          if (!controller.signal.aborted && statusRef.current !== "available") {
            retryIndex = 0
            void probe()
          }
        }, reconnectDebounceMs)
      }
    })

    return () => {
      controller.abort()
      clearRetryTimer()
      clearReconnectTimer()
      unsubscribe()
    }
  }, [
    active,
    api,
    nodeEpoch,
    probeNonce,
    reconnectDebounceMs,
    updateStatus,
  ])

  const retry = React.useCallback(() => {
    setProbeNonce((n) => n + 1)
  }, [])

  return {
    status,
    available: status === "available",
    capabilities,
    retry,
  }
}
