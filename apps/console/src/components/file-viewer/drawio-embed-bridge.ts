export const MAX_VIEWER_EXPORT_BYTES = 25 * 1024 * 1024

export interface DrawioBridgeCallbacks {
  onInit: () => void
  onLoaded: () => void
  onDraftChanged?: (xml: string) => void
  onExported: (result: {
    format: "png" | "svg"
    mimeType: string
    dataBase64?: string
    svgText?: string
  }) => void
  onError: (message: string) => void
}

export function buildDrawioLoadMessage(xmlContent: string, title: string, trackDraft = false): string {
  return JSON.stringify({
    action: "load",
    autosave: trackDraft ? 1 : 0,
    xml: xmlContent,
    title,
  })
}

export function buildDrawioExportMessage(format: "png" | "svg"): string {
  return JSON.stringify({
    action: "export",
    format: format === "svg" ? "xmlsvg" : "png",
    spin: "正在导出图片…",
    scale: format === "png" ? 2 : 1,
    border: 12,
  })
}

export function handleDrawioEmbedMessage(
  rawData: unknown,
  callbacks: DrawioBridgeCallbacks
): boolean {
  let msg: Record<string, unknown> | null = null
  if (typeof rawData === "string") {
    try {
      const parsed = JSON.parse(rawData) as unknown
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        msg = parsed as Record<string, unknown>
      }
    } catch {
      return false
    }
  } else if (rawData && typeof rawData === "object" && !Array.isArray(rawData)) {
    msg = rawData as Record<string, unknown>
  }
  if (!msg || typeof msg.event !== "string") return false

  if (msg.event === "init") {
    callbacks.onInit()
    return true
  }
  if (msg.event === "load") {
    callbacks.onLoaded()
    return true
  }
  if (msg.event === "autosave" && typeof msg.xml === "string") {
    callbacks.onDraftChanged?.(msg.xml)
    return true
  }
  if (msg.event === "export") {
    const rawFormat = msg.format === "xmlsvg" || msg.format === "svg" ? "svg" : "png"
    const data = typeof msg.data === "string" ? msg.data : ""
    if (!data) {
      callbacks.onError("外部引擎未返回有效导出数据")
      return true
    }
    if (data.length > MAX_VIEWER_EXPORT_BYTES * 1.4) {
      callbacks.onError("导出文件超过 25 MB 上限")
      return true
    }
    if (rawFormat === "svg") {
      if (data.startsWith("data:image/svg+xml;base64,")) {
        const base64 = data.slice("data:image/svg+xml;base64,".length)
        const svgText = decodeBase64Utf8(base64)
        callbacks.onExported({ format: "svg", mimeType: "image/svg+xml", svgText })
      } else {
        callbacks.onExported({ format: "svg", mimeType: "image/svg+xml", svgText: data })
      }
      return true
    }
    const comma = data.indexOf(",")
    const base64 = comma >= 0 ? data.slice(comma + 1) : data
    callbacks.onExported({ format: "png", mimeType: "image/png", dataBase64: base64 })
    return true
  }
  if (msg.event === "error") {
    callbacks.onError(typeof msg.message === "string" ? msg.message : "外部渲染引擎报错")
    return true
  }
  return false
}

function decodeBase64Utf8(base64: string): string {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new TextDecoder().decode(bytes)
}
