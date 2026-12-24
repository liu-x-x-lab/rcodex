const IMAGE_EXTENSION_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/bmp": "bmp",
  "image/svg+xml": "svg",
  "image/avif": "avif",
}

const IMAGE_EXTENSION_RE = /\.(png|jpe?g|gif|webp|bmp|svg|avif|ico)$/i
const HTML_DATA_IMAGE_RE =
  /<img[^>]+src=["'](data:(image\/(?:png|jpe?g|webp|gif|bmp));base64,([A-Za-z0-9+/=]+))["']/i

/** 识别待发图片文件：优先 MIME，其次常见图片扩展名兜底。 */
export function isPendingImageFile(file: File): boolean {
  if (file.type.startsWith("image/")) return true
  return IMAGE_EXTENSION_RE.test(file.name)
}

/**
 * 为无扩展名或匿名剪贴板图片补全标准扩展名，确保后端附件分类能稳定识别为 image。
 */
function normalizeClipboardFile(file: File, index: number): File {
  const mime = (file.type || "").toLowerCase().trim()
  if (!mime.startsWith("image/")) return file
  if (IMAGE_EXTENSION_RE.test(file.name)) return file
  const ext = IMAGE_EXTENSION_BY_MIME[mime] ?? "png"
  const rawBase = file.name.trim()
  const baseName =
    rawBase && rawBase.toLowerCase() !== "blob" && rawBase.toLowerCase() !== "image"
      ? rawBase
      : `pasted-image-${Date.now()}-${index + 1}`
  return new File([file], `${baseName}.${ext}`, {
    type: mime,
    lastModified: file.lastModified || Date.now(),
  })
}

function extractInlineHtmlImage(html: string): File | null {
  if (!html) return null
  const match = HTML_DATA_IMAGE_RE.exec(html)
  if (!match?.[2] || !match[3]) return null
  const mime = match[2].toLowerCase()
  const base64 = match[3]
  try {
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i)
    }
    const ext = IMAGE_EXTENSION_BY_MIME[mime] ?? "png"
    return new File([bytes], `pasted-image-${Date.now()}.${ext}`, { type: mime })
  } catch {
    return null
  }
}

/**
 * 从剪贴板提取文件：
 * 优先读取 `clipboardData.files`，仅在其为空时回退 `clipboardData.items`，
 * 防止 Chromium/Electron 同时暴露 `files` 与 `items.getAsFile()` 且时间戳差 1ms 导致同一图片被提取两份。
 */
export function extractClipboardFiles(clipboardData: DataTransfer | null | undefined): File[] {
  if (!clipboardData) return []
  const collected: File[] = []
  const seen = new Set<string>()
  const pushUnique = (file: File | null) => {
    if (!file) return
    const key = `${file.name.trim().toLowerCase()}:${file.size}:${file.type.toLowerCase()}`
    if (seen.has(key)) return
    seen.add(key)
    collected.push(file)
  }

  const directFiles = Array.from(clipboardData.files || []).filter(Boolean)
  if (directFiles.length > 0) {
    for (const file of directFiles) {
      pushUnique(file)
    }
  } else {
    for (const item of Array.from(clipboardData.items || [])) {
      if (item.kind !== "file") continue
      pushUnique(item.getAsFile())
    }
  }

  if (collected.length === 0 && typeof clipboardData.getData === "function") {
    const htmlImage = extractInlineHtmlImage(clipboardData.getData("text/html") || "")
    if (htmlImage) collected.push(htmlImage)
  }

  return collected.map((file, idx) => normalizeClipboardFile(file, idx))
}

/** 判断粘贴附件时是否应阻止浏览器把附带的文件名/图片链接作为纯文本写入输入框。 */
export function shouldPreventDefaultOnFilePaste(
  clipboardData: DataTransfer | null | undefined,
  files: File[],
): boolean {
  if (files.length === 0) return false
  const plain =
    typeof clipboardData?.getData === "function"
      ? (clipboardData.getData("text/plain") || "").trim()
      : ""
  if (!plain) return true
  if (files.some((f) => f.name && plain === f.name.trim())) return true
  if (/^(?:data:image\/|blob:)/i.test(plain)) return true
  return false
}

function isHtmlElement(node: unknown): node is HTMLElement {
  if (!node || typeof node !== "object") return false
  if (typeof HTMLElement !== "undefined") {
    return node instanceof HTMLElement
  }
  return true
}

function resolveCopyMountTarget(activeEl: HTMLElement | null): HTMLElement | null {
  if (typeof document === "undefined") return null
  const activeDialog = activeEl?.closest?.(
    '[role="dialog"], [data-slot="dialog-content"], dialog',
  )
  if (isHtmlElement(activeDialog)) {
    return activeDialog
  }
  const openDialogs = document.querySelectorAll?.(
    '[data-slot="dialog-content"]:not([data-closed]), [role="dialog"]:not([hidden])',
  )
  if (openDialogs && openDialogs.length > 0) {
    const topDialog = openDialogs[openDialogs.length - 1]
    if (isHtmlElement(topDialog)) {
      return topDialog
    }
  }
  return document.body ?? document.documentElement ?? null
}

function copyViaExecCommand(text: string): boolean {
  if (typeof document === "undefined" || typeof document.execCommand !== "function") {
    return false
  }
  const activeEl = isHtmlElement(document.activeElement) ? document.activeElement : null
  const mountTarget = resolveCopyMountTarget(activeEl)
  if (!mountTarget) return false

  const textarea = document.createElement("textarea")
  textarea.value = text
  textarea.setAttribute("readonly", "")
  textarea.setAttribute("aria-hidden", "true")
  textarea.setAttribute("inputmode", "none")
  textarea.tabIndex = -1
  textarea.style.position = "fixed"
  textarea.style.top = "0"
  textarea.style.left = "0"
  textarea.style.width = "1px"
  textarea.style.height = "1px"
  textarea.style.padding = "0"
  textarea.style.border = "0"
  textarea.style.outline = "none"
  textarea.style.opacity = "0"
  textarea.style.fontSize = "16px"
  textarea.style.pointerEvents = "none"

  mountTarget.appendChild(textarea)
  try {
    textarea.focus?.({ preventScroll: true })
    textarea.select?.()
    textarea.setSelectionRange?.(0, text.length)
    return Boolean(document.execCommand("copy"))
  } catch {
    return false
  } finally {
    textarea.remove()
    if (activeEl && typeof activeEl.focus === "function") {
      activeEl.focus({ preventScroll: true })
    }
  }
}

/**
 * 将文本写入系统剪贴板：
 * 1. 在安全上下文且浏览器提供 `navigator.clipboard.writeText` 时优先使用异步 Clipboard API；
 * 2. 在局域网 HTTP（非安全上下文）、Clipboard API 缺失或被权限策略拒绝时，
 *    回退为临时 `<textarea>` + `document.execCommand("copy")`，并挂载于当前活动弹窗内以避开焦点陷阱劫持。
 */
export async function copyTextToClipboard(text: string): Promise<void> {
  const nav = typeof navigator !== "undefined" ? navigator : undefined
  const win = typeof window !== "undefined" ? window : undefined
  const canUseAsyncClipboard =
    typeof nav?.clipboard?.writeText === "function" &&
    (win == null || win.isSecureContext !== false)

  if (canUseAsyncClipboard) {
    try {
      await nav.clipboard.writeText(text)
      return
    } catch {
      // Clipboard API 可能因权限策略或焦点状态拒绝，继续走选区复制兜底。
    }
  }

  if (copyViaExecCommand(text)) {
    return
  }

  throw new Error("clipboard_copy_failed")
}
