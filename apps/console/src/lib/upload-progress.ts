export type UploadInit = RequestInit & {
  onUploadProgress?: (fraction: number) => void
}

// 只替换最终发包环节。中继模式统计加密 RPC 的发送进度，握手和普通请求继续使用 fetch。
export function fetchWithProgress(
  input: RequestInfo | URL,
  init: UploadInit = {}
) {
  const { onUploadProgress, signal } = init
  if (!onUploadProgress) return globalThis.fetch(input, init)
  return new Promise<Response>((resolve, reject) => {
    signal?.throwIfAborted()
    const xhr = new XMLHttpRequest()
    xhr.open("POST", String(input))
    new Headers(init.headers).forEach((v, k) => xhr.setRequestHeader(k, v))
    xhr.responseType = "arraybuffer"
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total) onUploadProgress(e.loaded / e.total)
    }
    const abort = () => xhr.abort()
    xhr.onabort = () => reject(new DOMException("上传已取消", "AbortError"))
    xhr.onerror = () => reject(new Error("连接中断，请先查看目录再重试"))
    xhr.onload = () => {
      const headers = new Headers()
      for (const line of xhr.getAllResponseHeaders().split("\r\n")) {
        const colon = line.indexOf(":")
        if (colon > 0)
          headers.append(line.slice(0, colon), line.slice(colon + 1).trim())
      }
      resolve(
        new Response(xhr.status === 204 ? null : xhr.response, {
          status: xhr.status,
          headers,
        })
      )
    }
    xhr.onloadend = () => signal?.removeEventListener("abort", abort)
    signal?.addEventListener("abort", abort, { once: true })
    xhr.send(init.body as FormData | string)
  })
}
