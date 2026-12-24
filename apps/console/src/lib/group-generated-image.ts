import {
  gatewayApi,
  GatewayApiError,
  getConsoleAuthRevision,
} from "./gateway-api.ts"
import {
  getActiveRemoteNode,
  subscribeRemoteNodeSelection,
} from "./remote-node-selection.ts"

// 会话来自消息元数据。正文只能引用该会话下的标准生成图，不能用正文选择会话。
export function groupGeneratedPath(source: string, sessionId: unknown) {
  if (typeof sessionId !== "string" || !/^[\w-]+$/.test(sessionId)) return null
  // 采集器把父目录和基本名各截到 80 字符，再拼接 10 位路径摘要。
  const match =
    /^(?:\.\/)?\.rcodex\/generated-images\/([\w-]+)\/(?:[a-f0-9]{64}|[\w.][\w.-]{0,79}-[\w.][\w.-]{0,79}-[a-f0-9]{10})\.(?:png|jpe?g|gif|webp)$/.exec(
      source
    )
  return match && match[1] === sessionId ? source.replace(/^\.\//, "") : null
}

// 缓存 Blob 而非 URL，避免淘汰时撤销仍被预览窗口使用的地址。
const cache = new Map<string, Blob>()
let retained = 0
function clear() {
  cache.clear()
  retained = 0
}
subscribeRemoteNodeSelection(clear)
let revision = getConsoleAuthRevision()

export async function loadGroupGeneratedImage(
  groupId: string,
  sessionId: string,
  source: string,
  signal: AbortSignal,
  refresh = false
) {
  const path = groupGeneratedPath(source, sessionId)
  if (!path || !groupId) throw new Error("invalid_image_path")
  signal.throwIfAborted()
  const node = getActiveRemoteNode()
  const auth = getConsoleAuthRevision()
  if (auth !== revision) {
    clear()
    revision = auth
  }
  const key = JSON.stringify([node.epoch, auth, groupId, sessionId, path])
  const cached = cache.get(key)
  if (cached && !refresh) {
    cache.delete(key)
    cache.set(key, cached)
    return cached
  }
  let blob: Blob
  try {
    blob = await gatewayApi.fetchBotGroupImage(groupId, sessionId, path, signal)
  } catch (err) {
    // 只在历史会话或原图不存在时回查同群同路径，不绕过拒绝访问的回执。
    if (!(err instanceof GatewayApiError) || err.status !== 404) throw err
    signal.throwIfAborted()
    node.signal.throwIfAborted()
    if (auth !== getConsoleAuthRevision()) throw err
    blob = await gatewayApi.downloadBotGroupFile(groupId, "workspace", path, {
      inline: true,
      signal,
    })
  }
  signal.throwIfAborted()
  node.signal.throwIfAborted()
  if (
    auth !== getConsoleAuthRevision() ||
    !blob.size ||
    blob.size > 10 * 1024 * 1024 ||
    !/^image\/(png|jpeg|webp|gif)$/i.test(blob.type)
  ) {
    throw new Error("invalid_image_response")
  }
  retained += blob.size - (cache.get(key)?.size ?? 0)
  cache.set(key, blob)
  while (cache.size > 16 || retained > 24 * 1024 * 1024) {
    const first = cache.entries().next().value
    if (!first) break
    cache.delete(first[0])
    retained -= first[1].size
  }
  return blob
}
