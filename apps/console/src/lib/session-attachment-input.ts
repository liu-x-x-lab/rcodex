export const MAX_SESSION_ATTACHMENTS = 5
export const MAX_SESSION_ATTACHMENT_BYTES = 20 * 1024 * 1024

const SESSION_IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|svg|avif|ico)$/i

function isImageFile(file: File): boolean {
  if (file.type.startsWith("image/")) return true
  return SESSION_IMAGE_EXT_RE.test(file.name)
}

export interface AppendSessionFilesResult {
  nextFiles: File[]
  addedCount: number
  oversizedCount: number
  truncatedCount: number
  capacityFull: boolean
}

/**
 * 校验并追加会话待发附件（20 MB 上限、单轮最多 5 个）。
 */
export function appendSessionPendingFiles(
  prevFiles: File[],
  fileList: FileList | File[]
): AppendSessionFilesResult {
  const raw = Array.from(fileList)
  if (raw.length === 0) {
    return {
      nextFiles: prevFiles,
      addedCount: 0,
      oversizedCount: 0,
      truncatedCount: 0,
      capacityFull: false,
    }
  }

  const sizeValid = raw.filter((f) => f.size <= MAX_SESSION_ATTACHMENT_BYTES)
  const oversizedCount = raw.length - sizeValid.length

  if (sizeValid.length === 0) {
    return {
      nextFiles: prevFiles,
      addedCount: 0,
      oversizedCount,
      truncatedCount: 0,
      capacityFull: false,
    }
  }

  const remaining = MAX_SESSION_ATTACHMENTS - prevFiles.length
  if (remaining <= 0) {
    return {
      nextFiles: prevFiles,
      addedCount: 0,
      oversizedCount,
      truncatedCount: sizeValid.length,
      capacityFull: true,
    }
  }

  const accepted = sizeValid.slice(0, remaining)
  const truncatedCount = Math.max(0, sizeValid.length - accepted.length)
  return {
    nextFiles: [...prevFiles, ...accepted],
    addedCount: accepted.length,
    oversizedCount,
    truncatedCount,
    capacityFull: false,
  }
}

/**
 * 构造发送回合的最终 prompt：若用户仅粘贴图片或选择附件而未输入文字，自动补全非空引导文案，避免 /turns 与 /steer 返回 400。
 */
export function resolveSessionTurnPrompt(promptText: string, filesToSend: File[]): string {
  const trimmed = promptText.trim()
  if (trimmed) return trimmed
  if (filesToSend.length === 0) return ""
  return filesToSend.every(isImageFile)
    ? "请查看附带的图片并处理。"
    : "请查看附带的附件并处理。"
}
