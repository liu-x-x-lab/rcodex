import { useEffect, useRef, useState, type ReactElement } from "react"
import {
  AlertTriangleIcon,
  PaperclipIcon,
  UploadIcon,
  FileIcon,
  ImageOffIcon,
  FileWarningIcon,
  XIcon,
  DownloadIcon,
  RotateCwIcon,
  ZoomInIcon,
} from "lucide-react"
import {
  type BotGroupAttachment,
  GatewayApiError,
  gatewayApi,
  getBotGroupAttachmentPath,
  requestBlob,
} from "@/lib/gateway-api"
import { isPendingImageFile } from "@/lib/clipboard-files"
import {
  existingFiles,
  todoFileLimit,
  type TodoFile,
} from "@/lib/botgroup-todo-files"
import { cn } from "@/lib/utils"
import { useI18n } from "@/lib/i18n"
import {
  formatBotAttachmentSize,
  isBotImageAttachment,
  triggerBotAttachmentDownload,
} from "./bot-message-attachments"
import type { useTodoFiles } from "./use-botgroup-todo-files"
import { Button } from "./ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "./ui/dialog"
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip"
import { Skeleton } from "./ui/skeleton"
import { Spinner } from "./ui/spinner"
import { toast } from "./ui/toast"

type Editor = ReturnType<typeof useTodoFiles>
export type TodoPreview = { attachment: BotGroupAttachment; blob: Blob }
export function FileHint({
  label,
  children,
}: {
  label: string
  children: ReactElement
}) {
  if (!label) return children
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span tabIndex={0} className="inline-flex max-w-full min-w-0" />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent className="max-w-64 wrap-anywhere">
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

export function TodoFilePicker({ editor }: { editor: Editor }) {
  const { t } = useI18n()
  const ref = useRef<HTMLInputElement>(null)
  const count = editor.files.length
  const label = editor.full
    ? t("已达 5 个附件上限，移除后可继续添加")
    : t("添加附件")
  return (
    <>
      <input
        type="file"
        multiple
        hidden
        ref={ref}
        onChange={(e) => {
          editor.add(Array.from(e.target.files ?? []))
          e.target.value = ""
        }}
      />
      <FileHint label={label}>
        <Button
          size={count ? "xs" : "icon-xs"}
          aria-label={label}
          variant="ghost"
          className={
            count
              ? "bg-muted/70 px-1.5 font-mono text-[11.5px] tabular-nums"
              : "text-muted-foreground"
          }
          disabled={editor.full || editor.disabled}
          onClick={() => ref.current?.click()}
        >
          <PaperclipIcon className="size-3.5" />
          {count > 0 && count + "/5"}
        </Button>
      </FileHint>
    </>
  )
}
export function TodoDropOverlay({ editor }: { editor: Editor }) {
  const { t } = useI18n()
  if (!editor.dragging) return null
  return (
    <div
      className={cn(
        "pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-2 rounded-xl border-[1.5px] border-dashed text-sm",
        editor.full
          ? "border-warning-border bg-warning-soft/95 text-warning-foreground"
          : "border-[var(--brand-dot)] bg-[color-mix(in_srgb,var(--brand-dot)_10%,var(--card))] text-foreground"
      )}
    >
      {editor.full ? (
        <>
          <AlertTriangleIcon className="size-4" />
          {t("已达 5 个附件上限")}
        </>
      ) : (
        <>
          <UploadIcon className="size-4 text-[var(--brand-dot)]" />
          {t("松开添加到待办")} · {t("剩余")}{" "}
          {todoFileLimit - editor.files.length}
        </>
      )}
    </div>
  )
}

function useObjectUrl(blob?: Blob) {
  const [source, set] = useState<{ blob: Blob; url: string }>()
  useEffect(() => {
    if (!blob) {
      set(undefined)
      return
    }
    const value = URL.createObjectURL(blob)
    set({ blob, url: value })
    return () => URL.revokeObjectURL(value)
  }, [blob])
  return source && source.blob === blob ? source.url : ""
}

function isImage(v: TodoFile) {
  return "file" in v
    ? isPendingImageFile(v.file)
    : isBotImageAttachment(v.attachment)
}
function unavailable(error: unknown) {
  return error instanceof GatewayApiError && [404, 410].includes(error.status)
}

function FileTile({
  entry,
  group,
  editor,
  preview,
}: {
  entry: TodoFile
  group: string
  editor?: Editor
  preview: (v: TodoPreview) => void
}) {
  const { t } = useI18n()
  const image = isImage(entry)
  const att = "attachment" in entry ? entry.attachment : undefined
  const file = "file" in entry ? entry.file : undefined
  const name = att?.originalName ?? file?.name ?? ""
  const size = formatBotAttachmentSize(att?.size ?? file?.size)
  const [blob, loaded] = useState<Blob>()
  const [invalidLocal, hideLocal] = useState(false)
  const [broken, markBroken] = useState(false)
  const [retry, setRetry] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const target = useRef<HTMLDivElement>(null)
  const imageId = image ? att?.id : undefined
  const url = useObjectUrl(image ? (file ?? blob) : undefined)
  // 群内最多 1000 份附件，只有接近视口的图片才请求原图，离开时释放解码资源。
  useEffect(() => {
    const node = target.current
    if (!imageId || !node || broken || retry) return
    let controller: AbortController | undefined
    const observer = new IntersectionObserver(
      ([hit]) => {
        if (!hit?.isIntersecting) {
          controller?.abort()
          controller = undefined
          loaded(undefined)
          return
        }
        if (controller) return
        controller = new AbortController()
        const { signal } = controller
        void requestBlob(
          getBotGroupAttachmentPath(group, imageId),
          "image/*",
          signal,
          120000
        )
          .then((value) => {
            if (!signal.aborted) loaded(value)
          })
          .catch((err) => {
            if (signal.aborted) return
            if (unavailable(err)) markBroken(true)
            else setRetry(true)
          })
      },
      { rootMargin: "120px" }
    )
    observer.observe(node)
    return () => {
      observer.disconnect()
      controller?.abort()
    }
  }, [group, imageId, broken, retry])
  const failed = entry.status === "failed",
    pending = entry.status === "uploading"
  const remove = editor && (
    <Button
      aria-label={t("移除附件")}
      variant="ghost"
      size="icon-xs"
      disabled={editor.disabled}
      className={
        image && !broken
          ? "absolute top-0 right-0 size-4.5 rounded-full bg-background/85 shadow-xs hover:bg-destructive hover:text-white"
          : ""
      }
      onClick={() => editor.replace(entry.key)}
    >
      <XIcon />
    </Button>
  )
  const retryButton = (failed || retry) && (
    <Button
      aria-label={t("重试")}
      disabled={editor?.disabled}
      variant="ghost"
      size="icon-xs"
      className={
        image
          ? "absolute inset-x-0 bottom-0 h-5 w-full rounded-none bg-destructive-soft text-destructive-foreground"
          : ""
      }
      onClick={() => {
        if (file && editor)
          editor.replace(entry.key, {
            key: entry.key,
            file,
            status: "uploading",
          })
        else setRetry(false)
      }}
    >
      {image ? t("重试") : <RotateCwIcon />}
    </Button>
  )
  async function download() {
    if (!att || downloading) return
    setDownloading(true)
    try {
      await triggerBotAttachmentDownload(
        group,
        att,
        gatewayApi.downloadBotGroupAttachment
      )
    } catch (err) {
      if (unavailable(err)) markBroken(true)
      else toast.add({ title: t("下载附件失败"), type: "error" })
    } finally {
      setDownloading(false)
    }
  }
  const fileInfo = (
    <>
      {pending || downloading ? (
        <Spinner />
      ) : (
        <FileIcon className="size-3.5 shrink-0" />
      )}
      <span className="min-w-0 truncate" data-i18n-ignore="true">
        {name}
      </span>
      <span className="shrink-0 font-mono text-[11px] tabular-nums">
        {pending ? t("上传中") : failed ? t("上传失败") : size}
      </span>
    </>
  )
  return (
    <div
      ref={target}
      className={cn(
        "relative inline-flex min-w-0 items-center gap-1 rounded-lg text-xs",
        broken
          ? "h-7 max-w-[200px] bg-muted/45 px-2 text-muted-foreground"
          : image
            ? editor
              ? "size-12 shrink-0 overflow-hidden bg-muted"
              : "size-11 shrink-0 overflow-hidden bg-muted"
            : editor
              ? "h-9 max-w-[184px] bg-muted/80 pl-2"
              : "h-7 max-w-[196px] bg-muted/65",
        failed &&
          "bg-destructive-soft text-destructive-foreground ring-1 ring-destructive-border"
      )}
    >
      {broken ? (
        <FileHint label={t("原附件已不存在或已清理")}>
          <span
            aria-disabled
            className="inline-flex min-w-0 cursor-not-allowed items-center gap-1 opacity-75"
          >
            {image ? (
              <ImageOffIcon className="size-3.5 shrink-0" />
            ) : (
              <FileWarningIcon className="size-3.5 shrink-0" />
            )}
            <span className="truncate">{name}</span>
            <span className="shrink-0">{t("文件已失效")}</span>
          </span>
        </FileHint>
      ) : image ? (
        <>
          <Button
            size="icon-xs"
            variant="ghost"
            className="group size-full overflow-hidden p-0"
            disabled={!blob || !att}
            aria-label={name}
            onClick={() => {
              if (att && blob) preview({ attachment: att, blob })
            }}
          >
            {invalidLocal ? (
              <ImageOffIcon />
            ) : url && (file || blob) ? (
              <img
                src={url}
                alt={name}
                onError={() => {
                  if (att) markBroken(true)
                  else hideLocal(true)
                }}
                className="size-full object-cover"
              />
            ) : (
              <Skeleton className="size-full" />
            )}
            {pending ? (
              <span className="absolute inset-0 grid place-items-center bg-background/60">
                <Spinner />
              </span>
            ) : (
              blob && (
                <span className="absolute inset-0 grid place-items-center bg-black/30 text-white opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100">
                  <ZoomInIcon />
                </span>
              )
            )}
          </Button>
          {retryButton}
        </>
      ) : (
        <>
          <FileHint label={name}>
            {editor ? (
              <span className="inline-flex min-w-0 items-center gap-1">
                {fileInfo}
              </span>
            ) : (
              <Button
                variant="ghost"
                size="xs"
                disabled={downloading}
                onClick={download}
                className="min-w-0 gap-1 px-2"
              >
                {fileInfo}
                <DownloadIcon />
              </Button>
            )}
          </FileHint>
          {retryButton}
        </>
      )}
      {remove}
    </div>
  )
}

export function TodoAttachments({
  group,
  items,
  editor,
  preview,
}: {
  group: string
  items?: BotGroupAttachment[]
  editor?: Editor
  preview: (v: TodoPreview) => void
}) {
  const list = editor?.files ?? existingFiles(items)
  if (!list.length) return null
  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-1.5 pt-1"
      onClick={(e) => e.stopPropagation()}
    >
      {[...list]
        .sort((a, b) => Number(isImage(b)) - Number(isImage(a)))
        .map((entry) => (
          <FileTile
            key={entry.key + ("file" in entry ? ":local" : ":remote")}
            entry={entry}
            group={group}
            editor={editor}
            preview={preview}
          />
        ))}
    </div>
  )
}

export function TodoLightbox({
  group,
  value,
  close,
}: {
  group: string
  value: TodoPreview
  close: () => void
}) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const url = useObjectUrl(value.blob)
  async function download() {
    if (busy) return
    setBusy(true)
    try {
      await triggerBotAttachmentDownload(
        group,
        value.attachment,
        gatewayApi.downloadBotGroupAttachment
      )
    } catch (err) {
      toast.add({
        title: t(unavailable(err) ? "文件已失效" : "下载附件失败"),
        type: "error",
      })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close()
      }}
    >
      <DialogContent
        staticPresentation
        className="min-w-0 grid-cols-1 gap-3 sm:max-w-3xl"
      >
        <DialogHeader>
          <DialogTitle className="truncate pr-8" data-i18n-ignore="true">
            {value.attachment.originalName}
          </DialogTitle>
        </DialogHeader>
        <div className="flex max-h-[70vh] min-h-[200px] w-full items-center justify-center rounded-xl bg-muted/50 p-2">
          {url && (
            <img
              src={url}
              alt={value.attachment.originalName}
              className="max-h-[68vh] max-w-full rounded-lg object-contain"
            />
          )}
        </div>
        <Button
          className="justify-self-end"
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={download}
        >
          {busy ? <Spinner /> : <DownloadIcon />}
          {t("下载原图")}
        </Button>
      </DialogContent>
    </Dialog>
  )
}
