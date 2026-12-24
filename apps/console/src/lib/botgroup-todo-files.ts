import type { BotGroupAttachment } from "./gateway-api"

export const todoFileLimit = 5
export const todoByteLimit = 50 * 1024 * 1024
export type TodoFile =
  | {
      key: string
      status: "existing" | "uploaded"
      attachment: BotGroupAttachment
    }
  | { key: string; status: "uploading" | "failed"; file: File }

export function existingFiles(items: BotGroupAttachment[] = []): TodoFile[] {
  return items.map((attachment) => ({
    key: attachment.id,
    status: "existing",
    attachment,
  }))
}

export function acceptTodoFiles(files: File[], count: number) {
  const accepted: File[] = []
  const warnings: { name: string; reason: "empty" | "size" | "limit" }[] = []
  for (const file of files) {
    if (count + accepted.length >= todoFileLimit) {
      warnings.push({ name: "", reason: "limit" })
      break
    }
    if (!file.size || file.size > todoByteLimit) {
      warnings.push({ name: file.name, reason: file.size ? "size" : "empty" })
      continue
    }
    accepted.push(file)
  }
  return { accepted, warnings }
}

// PATCH 仅在引用变化时发送整组，避免修改文字时用旧快照覆盖并发新增的附件。
export function todoFilePatch(
  files: TodoFile[],
  original: BotGroupAttachment[] = []
) {
  if (
    files.length === original.length &&
    files.every(
      (v, i) => "attachment" in v && v.attachment.id === original[i]?.id
    )
  )
    return {}
  return {
    attachments: files.map((v) => {
      if (!("attachment" in v)) throw new Error("Incomplete attachment")
      return { id: v.attachment.id }
    }),
  }
}
