import type { DesktopFileTarget } from "./desktop-file-actions.ts"

export interface FileActionSource {
  groupId?: string
  fileName: string
  displayPath?: string
  sizeBytes?: number | null
  onLocateInSheet?: () => void
  downloadOriginal: () => Promise<void>
  resolveDesktopTarget?: () => DesktopFileTarget | Promise<DesktopFileTarget>
}

export interface FileViewerSource extends FileActionSource {
  sourceKey: string
  accessMode?: "referenced-readonly"
  archiveToDeliverables?: () => Promise<FileViewerSource>
  allowWorkspaceWriteback?: boolean
  statSize?: (signal?: AbortSignal) => Promise<number | null>
  readContent: (format: "text" | "base64", signal?: AbortSignal) => Promise<string>
}

export function triggerBrowserBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = fileName || "download"
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer()
  const bytes = new Uint8Array(buffer)
  let binary = ""
  const chunkSize = 0x8000
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize))
  }
  return btoa(binary)
}
