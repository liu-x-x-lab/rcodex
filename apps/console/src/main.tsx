import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "./index.css"
import { App } from "./App"
import { initializeDesktopFileCapabilities } from "@/lib/desktop-file-actions"

import { ConsoleErrorBoundary } from "@/components/console-error-boundary"
import { installPreloadRecovery } from "@/lib/console-recovery"

const removePreloadRecovery = installPreloadRecovery()
if (import.meta.hot) import.meta.hot.dispose(removePreloadRecovery)
void initializeDesktopFileCapabilities()

// 全局轻量滚动显隐标记：滚轮/触控板滚动时临时展示细滚动条，停止 800ms 后自动隐去（WeakMap 零泄漏）。
const scrollHideTimers = new WeakMap<HTMLElement, number>()
document.addEventListener(
  "scroll",
  (event) => {
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    if (target.dataset.scrolling !== "true") {
      target.dataset.scrolling = "true"
    }
    const prev = scrollHideTimers.get(target)
    if (prev !== undefined) window.clearTimeout(prev)
    const next = window.setTimeout(() => {
      delete target.dataset.scrolling
      scrollHideTimers.delete(target)
    }, 800)
    scrollHideTimers.set(target, next)
  },
  { capture: true, passive: true }
)

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ConsoleErrorBoundary scope="root">
      <App />
    </ConsoleErrorBoundary>
  </StrictMode>
)
