export const LOCAL_NODE_ID = "local"

const listeners = new Set<() => void>()
let controller = new AbortController()
let selection = { id: LOCAL_NODE_ID, name: "", epoch: 0, signal: controller.signal }

export function getActiveRemoteNode() {
  return selection
}

export function subscribeRemoteNodeSelection(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function selectRemoteNode(id: string, name = ""): void {
  if (selection.id === id) return
  const previous = controller
  controller = new AbortController()
  selection = { id, name, epoch: selection.epoch + 1, signal: controller.signal }
  // 请求、媒体缓存和实时订阅先同步失效，再由 React 重建节点视图。
  previous.abort()
  listeners.forEach((listener) => listener())
}
