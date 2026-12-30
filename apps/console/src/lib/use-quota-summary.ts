import * as React from "react"
import { platformApi } from "./platform-api"
import { createQuotaController } from "./quota-controller"
import {
  getActiveRemoteNode,
  subscribeRemoteNodeSelection,
} from "./remote-node-selection"

type SharedEntry = ReturnType<typeof createQuotaController> & {
  activeUsers: number
  interval?: number
  visibilityHandler: () => void
  key: string
}
const sharedControllers = new Map<string, SharedEntry>()

function getSharedController(node: ReturnType<typeof getActiveRemoteNode>, providerId: string) {
  const key = `${node.epoch}:${providerId}`
  if (node.signal.aborted) {
    return Object.assign(
      createQuotaController(platformApi.getProviderUsageSummary, node.signal, providerId),
      { activeUsers: 0, key, visibilityHandler: () => {} }
    )
  }
  let entry = sharedControllers.get(key)
  if (!entry) {
    const controller = createQuotaController(platformApi.getProviderUsageSummary, node.signal, providerId)
    entry = Object.assign(controller, {
      activeUsers: 0,
      key,
      visibilityHandler: () => {
        if (document.visibilityState === "visible") controller.load(false)
      },
    })
    const remove = () => {
      if (sharedControllers.get(key) !== entry) return
      entry?.stop()
      if (entry?.interval) window.clearInterval(entry.interval)
      document.removeEventListener("visibilitychange", entry!.visibilityHandler)
      sharedControllers.delete(key)
    }
    node.signal.addEventListener("abort", remove, { once: true })
    sharedControllers.set(key, entry)
  }
  return entry
}

function activate(entry: SharedEntry) {
  if (entry.activeUsers++ > 0) return
  entry.start()
  entry.interval = window.setInterval(() => {
    if (document.visibilityState === "visible") entry.load(false)
  }, 15 * 60 * 1000)
  document.addEventListener("visibilitychange", entry.visibilityHandler)
}

function deactivate(entry: SharedEntry) {
  entry.activeUsers = Math.max(0, entry.activeUsers - 1)
  if (entry.activeUsers > 0) return
  if (entry.interval) window.clearInterval(entry.interval)
  entry.interval = undefined
  document.removeEventListener("visibilitychange", entry.visibilityHandler)
  entry.stop()
}

export function resetQuotaSummary(providerId: string): void {
  if (!providerId) return
  const node = getActiveRemoteNode()
  const prefix = `${node.epoch}:`
  for (const entry of sharedControllers.values()) {
    if (entry.key.startsWith(prefix)) {
      entry.reset(providerId)
    }
  }
}

export function useQuotaSummary(active: boolean, providerId = "") {
  const node = React.useSyncExternalStore(subscribeRemoteNodeSelection, getActiveRemoteNode)
  const controller = React.useMemo(() => getSharedController(node, providerId), [node, providerId])
  const state = React.useSyncExternalStore(controller.subscribe, controller.getSnapshot)
  React.useEffect(() => {
    if (!active || node.signal.aborted) return
    activate(controller)
    return () => deactivate(controller)
  }, [active, controller, node])
  return {
    ...state,
    load: controller.load,
    refreshAccount: controller.refreshAccount,
  }
}
