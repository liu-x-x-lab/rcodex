export interface DesktopShellBridge {
  getPathForFile?: (file: File) => string
}

export interface DropPayloadResult {
  folderPaths: string[]
  attachmentFiles: File[]
}

/** 读取 Electron Desktop 注入在主 frame 的只读文件路径桥接接口；Web 端返回 null。 */
export function readDesktopShellBridge(): DesktopShellBridge | null {
  if (typeof globalThis === "undefined") return null
  const candidate = (globalThis as { rcodexDesktopShell?: unknown }).rcodexDesktopShell
  if (!candidate || typeof candidate !== "object") return null
  const bridge = candidate as DesktopShellBridge
  return typeof bridge.getPathForFile === "function" ? bridge : null
}

export function hasDesktopFolderPathSupport(
  bridge: DesktopShellBridge | null = readDesktopShellBridge()
): boolean {
  return typeof bridge?.getPathForFile === "function"
}

/** 对包含空白符的本地目录路径按双引号包裹，避免路径片段被拆分。 */
export function formatDroppedFolderPath(rawPath: string): string {
  const cleaned = rawPath.replace(/[\r\n\0]+/g, "").trim()
  if (!cleaned) return ""
  return /\s/.test(cleaned) ? `"${cleaned.replace(/"/g, '\\"')}"` : cleaned
}

/** 将一个或多个目录路径按双引号/空格规则插入草稿的指定选区或光标位置。 */
export function insertPathsAtSelection(
  draft: string,
  selectionStart: number,
  selectionEnd: number,
  folderPaths: string[]
): { nextDraft: string; nextCaret: number } {
  const formatted = folderPaths.map(formatDroppedFolderPath).filter(Boolean)
  if (formatted.length === 0) {
    return { nextDraft: draft, nextCaret: selectionEnd }
  }

  const safeStart = Math.max(0, Math.min(draft.length, selectionStart))
  const safeEnd = Math.max(safeStart, Math.min(draft.length, selectionEnd))
  const before = draft.slice(0, safeStart)
  const after = draft.slice(safeEnd)
  const tokenText = formatted.join(" ")
  const sepBefore = before.length > 0 && !/\s$/.test(before) ? " " : ""
  const sepAfter = after.length > 0 && !/^\s/.test(after) ? " " : ""

  const inserted = `${sepBefore}${tokenText}${sepAfter}`
  const nextDraft = `${before}${inserted}${after}`
  const nextCaret = before.length + sepBefore.length + tokenText.length
  return { nextDraft, nextCaret }
}

/** 将拖入的目录路径列表写入指定输入栏当前光标位，并同步恢复光标位置。 */
export function applyFolderPathsToTextarea(opts: {
  textarea: Pick<HTMLTextAreaElement, "selectionStart" | "selectionEnd" | "focus" | "setSelectionRange"> | null
  currentDraft: string
  folderPaths: string[]
  setDraft: (next: string) => void
}): boolean {
  const { textarea, currentDraft, folderPaths, setDraft } = opts
  if (folderPaths.length === 0) return false
  const start = textarea?.selectionStart ?? currentDraft.length
  const end = textarea?.selectionEnd ?? start
  const { nextDraft, nextCaret } = insertPathsAtSelection(
    currentDraft,
    start,
    end,
    folderPaths
  )
  setDraft(nextDraft)
  if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
    window.requestAnimationFrame(() => {
      if (!textarea) return
      textarea.focus({ preventScroll: true })
      textarea.setSelectionRange(nextCaret, nextCaret)
    })
  }
  return true
}

/**
 * 拆分拖拽事件中的目录与普通文件：
 * - Web 端（无 Desktop 桥接）直接保持现状，原样透传 files 列表；
 * - Desktop 端检测到目录项（webkitGetAsEntry()?.isDirectory）时提取本地绝对路径并从附件列表剥离，
 *   其余普通文件仍保留给原有附件上传流程。
 */
export function resolveDropPayload(
  dataTransfer: {
    items?: ArrayLike<{
      kind: string
      getAsFile: () => File | null
      webkitGetAsEntry?: () => { isDirectory?: boolean } | null
    }> | null
    files?: ArrayLike<File> | null
  } | null | undefined,
  bridge: DesktopShellBridge | null = readDesktopShellBridge()
): DropPayloadResult {
  if (!dataTransfer) {
    return { folderPaths: [], attachmentFiles: [] }
  }

  const getPathForFile =
    typeof bridge?.getPathForFile === "function" ? bridge.getPathForFile : null
  if (!getPathForFile) {
    return {
      folderPaths: [],
      attachmentFiles: Array.from(dataTransfer.files ?? []),
    }
  }

  const items = Array.from(dataTransfer.items ?? [])
  if (items.length === 0) {
    return {
      folderPaths: [],
      attachmentFiles: Array.from(dataTransfer.files ?? []),
    }
  }

  const folderPaths: string[] = []
  const seenFolders = new Set<string>()
  const attachmentFiles: File[] = []

  for (const item of items) {
    if (item.kind !== "file") continue
    const file = item.getAsFile()
    const entry = typeof item.webkitGetAsEntry === "function" ? item.webkitGetAsEntry() : null
    if (entry?.isDirectory) {
      if (file) {
        const resolved = getPathForFile(file)
        if (typeof resolved === "string" && resolved.trim() && !seenFolders.has(resolved)) {
          seenFolders.add(resolved)
          folderPaths.push(resolved)
        }
      }
      continue
    }
    if (file) {
      attachmentFiles.push(file)
    }
  }

  return { folderPaths, attachmentFiles }
}
