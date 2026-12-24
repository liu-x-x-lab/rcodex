import * as React from "react"
import type RFB from "@novnc/novnc"
import type { RfbChannel } from "@novnc/novnc"
import { computerUseSessionPath } from "@/lib/computer-use-api"
import type { ComputerUseConnection } from "@/lib/computer-use-stream"
import { getStoredToken, resolveGatewayUrl } from "@/lib/gateway-api"
import {
  createRelayAwareWebSocket,
  isRelayE2eeActiveForCurrentLocation,
  type RelayE2eeWebSocketLike,
} from "@/lib/relay-e2ee"
import { cn } from "@/lib/utils"

function nextVncConnectionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID()
  }
  return `vnc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

function createRelayVncChannel(socket: RelayE2eeWebSocketLike): RfbChannel {
  let binaryType: BinaryType = "arraybuffer"
  return {
    get readyState() {
      return socket.readyState
    },
    get binaryType() {
      return binaryType
    },
    set binaryType(value: BinaryType) {
      binaryType = value
    },
    get protocol() {
      return "binary"
    },
    get onopen() {
      return socket.onopen
    },
    set onopen(handler) {
      socket.onopen = handler
    },
    get onmessage() {
      return socket.onmessage
    },
    set onmessage(handler) {
      socket.onmessage = handler
    },
    get onerror() {
      return socket.onerror
    },
    set onerror(handler) {
      socket.onerror = handler
    },
    get onclose() {
      return socket.onclose
    },
    set onclose(handler) {
      socket.onclose = handler
    },
    send(data) {
      socket.send(data)
    },
    close(code, reason) {
      socket.close(code, reason)
    },
  }
}

export interface ComputerUseVncScreenProps {
  sessionId: string
  enabled: boolean
  visible?: boolean
  terminal?: boolean
  agentRunning?: boolean
  retryNonce?: number
  onReadOnlyClick?: () => void
  onConnectionChange?: (state: ComputerUseConnection) => void
  onVncConnectionId?: (vncConnectionId: string | null) => void
  onFallbackToJpeg?: () => void
}

/** 高帧率增量浏览视图：固定远端分辨率缩放适配，收起断流不释放控制权。 */
export function ComputerUseVncScreen({
  sessionId,
  enabled,
  visible = true,
  terminal = false,
  agentRunning = false,
  retryNonce = 0,
  onReadOnlyClick,
  onConnectionChange,
  onVncConnectionId,
  onFallbackToJpeg,
}: ComputerUseVncScreenProps) {
  const hostRef = React.useRef<HTMLDivElement>(null)
  const rfbRef = React.useRef<RFB | null>(null)
  const enabledRef = React.useRef(enabled)
  const [ready, setReady] = React.useState(false)

  const callbacksRef = React.useRef({
    onConnectionChange,
    onVncConnectionId,
    onFallbackToJpeg,
  })
  React.useLayoutEffect(() => {
    enabledRef.current = enabled
    callbacksRef.current = {
      onConnectionChange,
      onVncConnectionId,
      onFallbackToJpeg,
    }
  })

  React.useEffect(() => {
    const rfb = rfbRef.current
    if (!rfb) return
    rfb.viewOnly = !enabled
    rfb.focusOnClick = enabled
    if (enabled) {
      try {
        rfb.focus()
      } catch {
        // 忽略未挂载完成时的聚焦异常
      }
    }
  }, [enabled])

  React.useEffect(() => {
    const host = hostRef.current
    if (!host || !visible || terminal) {
      rfbRef.current?.disconnect()
      rfbRef.current = null
      setReady(false)
      callbacksRef.current.onVncConnectionId?.(null)
      callbacksRef.current.onConnectionChange?.("disconnected")
      return
    }

    let cancelled = false
    let rfb: RFB | null = null
    let connectedOnce = false
    const vncConnectionId = nextVncConnectionId()
    setReady(false)
    callbacksRef.current.onConnectionChange?.("connecting")
    callbacksRef.current.onVncConnectionId?.(null)

    const baseOrigin =
      typeof window !== "undefined" &&
      window.location?.origin &&
      window.location.origin !== "null"
        ? window.location.origin
        : "http://127.0.0.1"
    let wsUrlString = ""
    try {
      const wsUrl = new URL(
        resolveGatewayUrl(`${computerUseSessionPath(sessionId)}/vnc`),
        baseOrigin
      )
      wsUrl.protocol = wsUrl.protocol === "https:" ? "wss:" : "ws:"
      wsUrl.searchParams.set("token", getStoredToken())
      wsUrl.searchParams.set("vncConnectionId", vncConnectionId)
      wsUrlString = wsUrl.toString()
    } catch {
      setReady(false)
      callbacksRef.current.onVncConnectionId?.(null)
      callbacksRef.current.onConnectionChange?.("disconnected")
      callbacksRef.current.onFallbackToJpeg?.()
      return
    }

    void import("@novnc/novnc")
      .then((mod) => {
        if (cancelled || !hostRef.current) return
        const RfbCtor = mod.default
        const channelOrUrl = isRelayE2eeActiveForCurrentLocation()
          ? createRelayVncChannel(createRelayAwareWebSocket(wsUrlString))
          : wsUrlString
        rfb = new RfbCtor(hostRef.current, channelOrUrl, {
          shared: true,
          wsProtocols: ["binary"],
        })
        rfbRef.current = rfb
        rfb.scaleViewport = true
        rfb.resizeSession = false
        rfb.clipViewport = false
        rfb.dragViewport = false
        rfb.background = "transparent"
        rfb.viewOnly = !enabledRef.current
        rfb.focusOnClick = enabledRef.current

        rfb.addEventListener("connect", () => {
          if (cancelled) return
          connectedOnce = true
          setReady(true)
          callbacksRef.current.onConnectionChange?.("connected")
          callbacksRef.current.onVncConnectionId?.(vncConnectionId)
          if (enabledRef.current) {
            try {
              rfb?.focus()
            } catch {
              // 忽略聚焦失败
            }
          }
        })

        rfb.addEventListener("securityfailure", () => {
          if (cancelled) return
          setReady(false)
          callbacksRef.current.onVncConnectionId?.(null)
          callbacksRef.current.onConnectionChange?.("disconnected")
          callbacksRef.current.onFallbackToJpeg?.()
        })

        rfb.addEventListener("disconnect", (event) => {
          if (cancelled) return
          const clean = Boolean(
            (event as CustomEvent<{ clean?: boolean }>).detail?.clean
          )
          setReady(false)
          callbacksRef.current.onVncConnectionId?.(null)
          callbacksRef.current.onConnectionChange?.("disconnected")
          if (!connectedOnce && !clean) {
            callbacksRef.current.onFallbackToJpeg?.()
          }
        })
      })
      .catch(() => {
        if (cancelled) return
        setReady(false)
        callbacksRef.current.onVncConnectionId?.(null)
        callbacksRef.current.onConnectionChange?.("disconnected")
        callbacksRef.current.onFallbackToJpeg?.()
      })

    return () => {
      cancelled = true
      callbacksRef.current.onVncConnectionId?.(null)
      if (rfbRef.current === rfb) {
        rfbRef.current = null
      }
      try {
        rfb?.disconnect()
      } catch {
        // 忽略清理断连异常
      }
    }
  }, [sessionId, visible, terminal, retryNonce])

  return (
    <div
      className={cn(
        "relative flex h-full w-full items-center justify-center overflow-hidden rounded-[10px] border bg-background transition-[border-color,box-shadow] duration-150",
        enabled
          ? "border-primary/70 ring-2 ring-primary/20 shadow-sm"
          : "border-border/70 shadow-xs cursor-default"
      )}
      onPointerDownCapture={(event) => {
        if (!enabled && agentRunning && event.button === 0) {
          onReadOnlyClick?.()
        }
      }}
    >
      {!ready && (
        <p
          role="status"
          className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-muted-foreground"
        >
          等待浏览器画面
        </p>
      )}
      <div
        ref={hostRef}
        aria-label="浏览器画面"
        className={cn(
          "h-full w-full [&>div]:!h-full [&>div]:!w-full [&>div]:!bg-transparent",
          enabled
            ? "[&_canvas]:!cursor-auto"
            : "[&_canvas]:!cursor-default"
        )}
      />
    </div>
  )
}
