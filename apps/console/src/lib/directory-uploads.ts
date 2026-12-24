import { GatewayApiError, type FileUpload } from "./gateway-api.ts"
import { getActiveRemoteNode } from "./remote-node-selection.ts"

export type SendFile = (
  request: FileUpload
) => Promise<{ name: string; relativePath: string }>

export function copyName(name: string, n: number) {
  if (!n) return name
  const dot = name.lastIndexOf(".")
  const split = dot > 0 ? dot : name.length
  return name.slice(0, split) + " (" + n + ")" + name.slice(split)
}

export class UploadItem {
  file: File
  name: string
  progress = 0
  error = ""
  result = ""
  controller = new AbortController()
  constructor(file: File) {
    this.file = file
    this.name = file.name
  }
  get pending() {
    return !this.error && !this.result && !this.controller.signal.aborted
  }
}

export class DirectoryUploads {
  readonly path: string
  readonly scope: string
  readonly label: string
  readonly items: UploadItem[]
  private send: SendFile
  private node = getActiveRemoteNode()
  running = false

  constructor(
    files: File[],
    path: string,
    scope: string,
    label: string,
    send: SendFile
  ) {
    this.items = files.map((file) => new UploadItem(file))
    this.path = path
    this.scope = scope
    this.label = label
    this.send = send
  }

  cancel() {
    for (const item of this.items) if (item.pending) item.controller.abort()
  }

  // 同批串行，避免同时缓冲多份中继密文。仅明确的同名回执可以自动重发。
  async run(notify: () => void, retry = false) {
    if (this.running || this.node.signal.aborted) return
    this.running = true
    if (retry) {
      for (const item of this.items) {
        if (item.error) {
          item.error = ""
          item.progress = 0
        }
      }
    }
    notify()
    try {
      for (const item of this.items) {
        if (!item.pending) continue
        const signal = item.controller.signal
        for (let n = 0; ; n++) {
          if (this.node.signal.aborted) {
            this.cancel()
            return
          }
          if (signal.aborted) break
          item.name = copyName(item.file.name, n)
          item.progress = 0
          notify()
          try {
            const receipt = await this.send({
              file: item.file,
              path: this.path,
              name: item.name,
              signal,
              onProgress: (fraction) => {
                if (!signal.aborted) {
                  item.progress = Math.min(99, Math.floor(fraction * 100))
                  notify()
                }
              },
            })
            item.name = receipt.name
            item.result = receipt.relativePath
            item.progress = 100
          } catch (err) {
            if (signal.aborted) break
            if (
              err instanceof GatewayApiError &&
              err.status === 409 &&
              err.code === "file_exists" &&
              n < 20
            )
              continue
            item.error =
              err instanceof GatewayApiError && [404, 405].includes(err.status)
                ? "目录不存在或 Gateway 不支持上传"
                : err instanceof Error
                  ? err.message
                  : "上传失败"
          }
          break
        }
        notify()
      }
    } finally {
      this.running = false
      notify()
    }
  }
}
