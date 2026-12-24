import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type ClipboardEvent,
} from "react"
import {
  extractClipboardFiles,
  shouldPreventDefaultOnFilePaste,
} from "@/lib/clipboard-files"
import {
  acceptTodoFiles,
  todoFileLimit,
  type TodoFile,
} from "@/lib/botgroup-todo-files"
import { gatewayApi } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"

let fileSequence = 0
export function useTodoFiles(
  group: string,
  files: TodoFile[],
  update: (fn: (current: TodoFile[]) => TodoFile[]) => void,
  disabled: boolean
) {
  const { t } = useI18n()
  const [warning, warn] = useState("")
  const [dragging, drag] = useState(false)
  const depth = useRef(0)
  const requests = useRef(new Map<string, AbortController>())
  const full = files.length >= todoFileLimit
  const uploading = files.some((v) => v.status === "uploading")
  const blocked = uploading
    ? t("附件上传中，请稍候")
    : files.some((v) => v.status === "failed")
      ? t("请先重试或移除上传失败的附件")
      : ""
  const replace = useCallback(
    (key: string, next?: TodoFile) => {
      update((current) =>
        current.flatMap((entry) =>
          entry.key !== key ? [entry] : next ? [next] : []
        )
      )
    },
    [update]
  )
  useEffect(() => {
    const active = requests.current
    return () => {
      active.forEach((c) => c.abort())
      active.clear()
    }
  }, [group])
  useEffect(() => {
    const active = requests.current
    for (const [key, c] of active) {
      if (!files.some((v) => v.key === key && v.status === "uploading")) {
        c.abort()
        active.delete(key)
      }
    }
    for (const entry of files) {
      if (entry.status !== "uploading" || active.has(entry.key)) continue
      const { key, file } = entry
      const controller = new AbortController()
      active.set(key, controller)
      // 只认当前文件的这次请求，移除、重试和切群均可让旧回包失效。
      const finish = (next: TodoFile) => {
        if (active.get(key) !== controller || controller.signal.aborted) return
        active.delete(key)
        replace(key, next)
      }
      void gatewayApi
        .uploadBotGroupAttachments(group, [file], controller.signal)
        .then(([attachment]) => {
          if (!attachment?.id) throw new Error("Missing attachment")
          finish({ key, status: "uploaded", attachment })
        })
        .catch(() => finish({ key, status: "failed", file }))
    }
  }, [files, group, replace])
  function add(input: File[]) {
    if (disabled || !input.length) return
    const { accepted, warnings } = acceptTodoFiles(input, files.length)
    warn(
      warnings
        .slice(0, 5)
        .map(({ name, reason }) =>
          reason === "limit"
            ? t("单条待办最多 5 个附件，已忽略超出文件")
            : name +
              " · " +
              t(
                reason === "size" ? "超过 50 MB 上限，已跳过" : "不能上传空文件"
              )
        )
        .join(" · ")
    )
    if (accepted.length)
      update((current) =>
        [
          ...current,
          ...accepted.map((file) => ({
            file,
            key: "local-" + ++fileSequence,
            status: "uploading" as const,
          })),
        ].slice(0, todoFileLimit)
      )
  }
  function intercept(event: DragEvent) {
    if (!event.dataTransfer.types.includes("Files")) return false
    event.preventDefault()
    event.stopPropagation()
    return true
  }
  const dropZone = {
    onDragEnter(event: DragEvent) {
      if (intercept(event) && !disabled && ++depth.current === 1) drag(true)
    },
    onDragOver(event: DragEvent) {
      if (intercept(event))
        event.dataTransfer.dropEffect = disabled ? "none" : "copy"
    },
    onDragLeave(event: DragEvent) {
      event.stopPropagation()
      if (depth.current > 0 && --depth.current === 0) drag(false)
    },
    onDrop(event: DragEvent) {
      depth.current = 0
      drag(false)
      if (intercept(event)) add(Array.from(event.dataTransfer.files))
    },
  }
  function paste(event: ClipboardEvent) {
    const pasted = extractClipboardFiles(event.clipboardData)
    if (!pasted.length) return
    event.stopPropagation()
    if (shouldPreventDefaultOnFilePaste(event.clipboardData, pasted))
      event.preventDefault()
    add(pasted)
  }
  return {
    files,
    disabled,
    full,
    uploading,
    blocked,
    warning,
    warn,
    dragging,
    add,
    replace,
    paste,
    dropZone,
  }
}
