import * as React from "react"

export function isWindowActivityPaused(input: { hidden: boolean; focused: boolean }): boolean {
  return Boolean(input.hidden || !input.focused)
}

export function syncWindowInactiveAttribute(
  root: HTMLElement | null | undefined,
  inactive: boolean
): void {
  if (!root) return
  if (inactive) {
    root.dataset.windowInactive = "1"
  } else {
    delete root.dataset.windowInactive
  }
}

function computeWindowActive(): boolean {
  if (typeof document === "undefined") return true
  if (document.visibilityState === "hidden") return false
  if (typeof document.hasFocus === "function") {
    return document.hasFocus()
  }
  return true
}

let currentWindowActive = computeWindowActive()
const windowActiveListeners = new Set<() => void>()
let trackerInstallCount = 0
let cleanupDomListeners: (() => void) | null = null

function setCurrentWindowActive(nextActive: boolean): void {
  if (typeof document !== "undefined") {
    syncWindowInactiveAttribute(document.documentElement, !nextActive)
  }
  if (currentWindowActive === nextActive) return
  currentWindowActive = nextActive
  for (const listener of windowActiveListeners) {
    listener()
  }
}

/**
 * 在根节点挂载 visibilitychange / blur / focus 监听：
 * 页面不可见或窗口失焦时标记 `data-window-inactive="1"` 暂停无限装饰动画，聚焦恢复后清除。
 */
export function installWindowActivityTracker(): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return () => {}
  }
  trackerInstallCount += 1
  if (!cleanupDomListeners) {
    const syncFromDom = () => {
      setCurrentWindowActive(computeWindowActive())
    }
    const handleBlur = () => {
      setCurrentWindowActive(false)
    }
    const handleFocus = () => {
      setCurrentWindowActive(document.visibilityState !== "hidden")
    }
    syncFromDom()
    document.addEventListener("visibilitychange", syncFromDom)
    window.addEventListener("blur", handleBlur)
    window.addEventListener("focus", handleFocus)
    cleanupDomListeners = () => {
      document.removeEventListener("visibilitychange", syncFromDom)
      window.removeEventListener("blur", handleBlur)
      window.removeEventListener("focus", handleFocus)
      cleanupDomListeners = null
    }
  }
  return () => {
    trackerInstallCount = Math.max(0, trackerInstallCount - 1)
    if (trackerInstallCount === 0 && cleanupDomListeners) {
      cleanupDomListeners()
    }
  }
}

export function subscribeWindowActive(listener: () => void): () => void {
  const stopTracker = installWindowActivityTracker()
  windowActiveListeners.add(listener)
  return () => {
    windowActiveListeners.delete(listener)
    stopTracker()
  }
}

export function getWindowActiveSnapshot(): boolean {
  return currentWindowActive
}

export function useWindowActive(): boolean {
  return React.useSyncExternalStore(
    subscribeWindowActive,
    getWindowActiveSnapshot,
    () => true
  )
}
