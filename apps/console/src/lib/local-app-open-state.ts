import { GatewayApiError, getConsoleAuthRevision, getGatewayBasePrefix, getStoredToken, requestJson } from "./gateway-api.ts"
import { getActiveRemoteNode, LOCAL_NODE_ID, subscribeRemoteNodeSelection } from "./remote-node-selection.ts"
import { isLoopbackHost } from "./relay-e2ee.ts"

export function isDirectLocalGateway() {
  return typeof window !== "undefined" && isLoopbackHost(window.location.hostname)
    && !getGatewayBasePrefix() && getActiveRemoteNode().id === LOCAL_NODE_ID
}

export function localAppScope() {
  if (typeof window === "undefined") return () => false
  const origin = window.location.origin
  const node = getActiveRemoteNode()
  const revision = getConsoleAuthRevision()
  const token = getStoredToken()
  return () => isDirectLocalGateway() && origin === window.location.origin && node === getActiveRemoteNode()
    && revision === getConsoleAuthRevision() && token === getStoredToken()
}

const listeners = new Set<() => void>()
let state: { current: () => boolean; enabled: boolean; unavailable?: boolean; expires: number; pending?: Promise<boolean> } | undefined

export function subscribeLocalAppOpenEnabled(listener: () => void) {
  listeners.add(listener)
  const unsubscribe = subscribeRemoteNodeSelection(listener)
  return () => { listeners.delete(listener); unsubscribe() }
}

export function getLocalAppOpenEnabled() {
  return Boolean(state?.enabled && state.current() && state.expires > Date.now())
}

export function getLocalAppOpenStatus() {
  if (!isDirectLocalGateway()) return "unavailable"
  if (!state?.current() || state.expires <= Date.now()) return "unknown"
  return state.unavailable ? "unavailable" : state.enabled ? "enabled" : "disabled"
}

export function setLocalAppOpenEnabled(enabled: boolean, unavailable = false) {
  if (!isDirectLocalGateway()) return
  state = { current: localAppScope(), enabled, unavailable, expires: Date.now() + 60_000 }
  listeners.forEach(listener => listener())
}

export async function ensureLocalAppOpenState(): Promise<boolean> {
  if (!isDirectLocalGateway()) return false
  if (state?.current()) {
    if (state.pending) return state.pending
    if (state.expires > Date.now()) return state.enabled
  }
  const current = localAppScope()
  const pending = requestJson<{ allowLocalAppOpen: boolean }>("/console-api/system/local-app-open", {
    signal: getActiveRemoteNode().signal, redirect: "error", timeoutMs: 5000,
  }).then(result => result.allowLocalAppOpen === true, error => {
    // 明确拒绝才缓存关闭，瞬态故障允许下次操作立即重试。
    if (error instanceof GatewayApiError && error.status === 403) return "unavailable" as const
    if (state?.current === current) state = undefined
    return undefined
  }).then(enabled => {
    // 旧请求不能覆盖用户刚保存的开关，也不能跨登录或节点复用。
    if (!current()) return false
    if (enabled !== undefined && state?.current === current) setLocalAppOpenEnabled(enabled === true, enabled === "unavailable")
    return getLocalAppOpenEnabled()
  })
  state = { current, pending, expires: 0, enabled: false }
  return pending
}
