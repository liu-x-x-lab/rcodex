export interface DesktopLowPowerPayload {
  active: boolean
  reason?: string
}

type DesktopPowerListener = (payload: DesktopLowPowerPayload) => void

interface DesktopShellPowerBridge {
  onLowPowerMode?: (listener: DesktopPowerListener) => () => void
}

const listeners = new Set<DesktopPowerListener>()

export function subscribeDesktopLowPower(listener: DesktopPowerListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function dispatchDesktopLowPower(payload: DesktopLowPowerPayload): void {
  for (const listener of listeners) {
    try {
      listener(payload)
    } catch {
      // 避免单个监听异常阻断其余降载动作
    }
  }
}

/**
 * 接入桌面壳后台低功耗 IPC：仅触发清理与降载通知，不影响当前激活会话显示。
 */
export function installDesktopPowerBridge(options?: {
  onClearCaches?: () => void
}): () => void {
  const unsubscribeLocal = subscribeDesktopLowPower((payload) => {
    if (!payload?.active) return
    options?.onClearCaches?.()
  })

  if (typeof window === "undefined") {
    return unsubscribeLocal
  }
  const bridge = (window as Window & { rcodexDesktopShell?: DesktopShellPowerBridge })
    .rcodexDesktopShell
  if (typeof bridge?.onLowPowerMode !== "function") {
    return unsubscribeLocal
  }
  const unsubscribeIpc = bridge.onLowPowerMode((payload) => {
    dispatchDesktopLowPower({
      active: Boolean(payload?.active),
      reason: typeof payload?.reason === "string" ? payload.reason : undefined,
    })
  })
  return () => {
    unsubscribeIpc?.()
    unsubscribeLocal()
  }
}
