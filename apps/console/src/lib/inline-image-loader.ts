import {
  gatewayApi,
  GatewayApiError,
  getConsoleAuthRevision,
  subscribeAuthRevision,
  requestBlob,
} from "./gateway-api.ts"
import {
  getActiveRemoteNode,
  subscribeRemoteNodeSelection,
} from "./remote-node-selection.ts"
import { groupGeneratedPath } from "./group-generated-image.ts"
import { limited } from "./inline-media.ts"

export type Owner = { group?: string; bot?: string; session?: string }
export type Picture = {
  blob: Blob
  thumb: boolean
  size: number
  gif: boolean
  ratio?: number
}
const cache = new Map<string, Picture>()
let bytes = 0
function clear() {
  cache.clear()
  bytes = 0
}
subscribeRemoteNodeSelection(clear)
subscribeAuthRevision(clear)
export function loadPicture(
  owner: Owner,
  href: string,
  width: number,
  signal: AbortSignal,
  refresh = false
) {
  const epoch = getActiveRemoteNode().epoch,
    auth = getConsoleAuthRevision()
  const key = JSON.stringify([epoch, auth, owner, href, width])
  function check() {
    signal.throwIfAborted()
    if (
      epoch !== getActiveRemoteNode().epoch ||
      auth !== getConsoleAuthRevision()
    )
      throw new DOMException("Expired", "AbortError")
  }
  return limited(signal, async () => {
    check()
    const hit = cache.get(key)
    if (hit && !refresh) {
      cache.delete(key)
      cache.set(key, hit)
      return hit
    }
    const { group, bot, session } = owner
    const root = group
      ? "/botgroups/" + encodeURIComponent(group) + "/files"
      : "/taskbots/" + encodeURIComponent(bot!) + "/workspace-files"
    const qs = new URLSearchParams({ inline: "1" })
    if (width) {
      qs.set("variant", "thumb")
      qs.set("w", String(width))
    }
    if (
      group &&
      /\.rcodex\/generated-images\//i.test(decodeURIComponent(href))
    ) {
      const path = groupGeneratedPath(href, session)
      if (!path) throw new GatewayApiError("Unavailable", 403)
      qs.set("scope", "workspace")
      qs.set("path", path)
    } else {
      const { file } = group
        ? await gatewayApi.resolveBotGroupFileLink(group, href, signal)
        : await gatewayApi.resolveTaskBotFileLink(bot!, href, signal)
      check()
      if ("fileToken" in file) qs.set("fileToken", file.fileToken)
      else {
        qs.set("scope", file.scope)
        qs.set("path", file.relativePath)
      }
    }
    let headers = new Headers()
    const blob = await requestBlob(
      root + "/download?" + qs,
      "image/*",
      signal,
      60000,
      (h) => {
        headers = h
      }
    )
    check()
    if (!/^image\/(png|jpe?g|gif|webp)$/i.test(blob.type.split(";")[0]))
      throw new GatewayApiError("Unavailable", 403)
    const size = Number(headers.get("X-Image-Original-Bytes")) || blob.size
    const w = Number(headers.get("X-Image-Width")),
      h = Number(headers.get("X-Image-Height"))
    const pic = {
      blob,
      size,
      thumb: headers.get("X-Image-Variant") === "thumb",
      gif:
        size > 500 * 1024 &&
        headers.get("X-Image-Original-Mime") === "image/gif",
      ratio: w > 0 && h > 0 ? w / h : undefined,
    }
    if (width && blob.size <= 32 * 1024 * 1024) {
      bytes += blob.size - (cache.get(key)?.blob.size ?? 0)
      cache.set(key, pic)
      while (cache.size > 32 || bytes > 32 * 1024 * 1024) {
        const oldest = cache.keys().next().value!
        bytes -= cache.get(oldest)!.blob.size
        cache.delete(oldest)
      }
    }
    return pic
  })
}
