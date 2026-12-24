import * as React from "react"
import { DownloadIcon, FileIcon } from "lucide-react"
import { FileArtifactCard } from "@/components/file-viewer/file-artifact-card"
import type { FileOpenActionRequest } from "@/components/file-viewer/file-context-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import {
  triggerBrowserBlobDownload,
  type FileViewerSource,
} from "@/lib/file-content-source"
import type { BotGroupAttachment } from "@/lib/gateway-api"
import { isHtmlFileName } from "@/lib/html-artifact-links"
import { cn } from "@/lib/utils"

export function formatBotAttachmentSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return ""
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function isBotImageAttachment(att: BotGroupAttachment): boolean {
  return att.kind === "image" || /^image\/(png|jpeg|webp|gif)$/i.test(att.mimeType || "")
}

export async function triggerBotAttachmentDownload(
  scopeId: string,
  attachment: BotGroupAttachment,
  downloadAttachment: (scopeId: string, attachmentId: string) => Promise<Blob>
): Promise<void> {
  const blob = await downloadAttachment(scopeId, attachment.id)
  triggerBrowserBlobDownload(blob, attachment.originalName || "attachment")
}

function BotFileAttachmentChip({
  scopeId,
  attachment,
  downloadAttachment,
}: {
  scopeId: string
  attachment: BotGroupAttachment
  downloadAttachment: (scopeId: string, attachmentId: string) => Promise<Blob>
}) {
  const [downloading, setDownloading] = React.useState(false)

  async function handleDownload() {
    if (downloading) return
    setDownloading(true)
    try {
      await triggerBotAttachmentDownload(scopeId, attachment, downloadAttachment)
    } catch (err) {
      toast.add({
        title: "下载附件失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setDownloading(false)
    }
  }

  return (
    <button
      type="button"
      onClick={handleDownload}
      disabled={downloading}
      className="flex max-w-72 items-center gap-2 rounded-xl border border-border/60 bg-muted/40 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-muted/75 disabled:opacity-60"
      title={`下载 ${attachment.originalName}`}
    >
      {downloading ? (
        <Spinner className="size-3.5 shrink-0 text-muted-foreground" />
      ) : (
        <FileIcon className="size-3.5 shrink-0 text-muted-foreground" />
      )}
      <span className="min-w-0 flex-1 truncate font-medium text-foreground">
        {attachment.originalName}
      </span>
      {attachment.size > 0 && (
        <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
          {formatBotAttachmentSize(attachment.size)}
        </span>
      )}
      <DownloadIcon className="size-3 shrink-0 text-muted-foreground" />
    </button>
  )
}

function BotImageThumbnail({
  scopeId,
  attachment,
  getCachedImageUrl,
  loadImageUrl,
  downloadAttachment,
  onPreview,
}: {
  scopeId: string
  attachment: BotGroupAttachment
  getCachedImageUrl: (scopeId: string, attachmentId: string) => string
  loadImageUrl: (scopeId: string, attachmentId: string) => Promise<string>
  downloadAttachment: (scopeId: string, attachmentId: string) => Promise<Blob>
  onPreview: (url: string, name: string) => void
}) {
  const [blobUrl, setBlobUrl] = React.useState(() =>
    getCachedImageUrl(scopeId, attachment.id)
  )
  const [failed, setFailed] = React.useState(false)

  React.useEffect(() => {
    let active = true
    const cached = getCachedImageUrl(scopeId, attachment.id)
    if (cached) {
      setBlobUrl(cached)
      setFailed(false)
      return
    }
    setBlobUrl("")
    setFailed(false)
    loadImageUrl(scopeId, attachment.id).then((url) => {
      if (!active) return
      if (url) {
        setBlobUrl(url)
      } else {
        setFailed(true)
      }
    })
    return () => {
      active = false
    }
  }, [scopeId, attachment.id, getCachedImageUrl, loadImageUrl])

  if (failed) {
    return (
      <BotFileAttachmentChip
        scopeId={scopeId}
        attachment={attachment}
        downloadAttachment={downloadAttachment}
      />
    )
  }

  if (!blobUrl) {
    return <Skeleton className="h-28 w-40 rounded-xl" />
  }

  return (
    <button
      type="button"
      onClick={() => onPreview(blobUrl, attachment.originalName)}
      className="group/img relative overflow-hidden rounded-xl border border-border/60 bg-muted/30 transition-opacity hover:opacity-95 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      aria-label={`预览图片 ${attachment.originalName}`}
    >
      <img
        src={blobUrl}
        alt={attachment.originalName}
        loading="lazy"
        className="max-h-52 max-w-64 object-cover"
      />
    </button>
  )
}

/** 渲染群聊与单智能体对话消息中的图片缩略图与文件附件卡片。 */
export function BotMessageAttachments({
  scopeId,
  sourcePrefix,
  attachments,
  align,
  excludeHtmlFiles = false,
  getCachedImageUrl,
  loadImageUrl,
  downloadAttachment,
  onPreviewImage,
  onOpenFile,
  onLocateAttachment,
}: {
  scopeId: string
  sourcePrefix: string
  attachments: BotGroupAttachment[]
  align: "start" | "end"
  excludeHtmlFiles?: boolean
  getCachedImageUrl: (scopeId: string, attachmentId: string) => string
  loadImageUrl: (scopeId: string, attachmentId: string) => Promise<string>
  downloadAttachment: (scopeId: string, attachmentId: string) => Promise<Blob>
  onPreviewImage: (url: string, name: string) => void
  onOpenFile?: (source: FileViewerSource, req: FileOpenActionRequest) => void
  onLocateAttachment?: (att: BotGroupAttachment) => void
}) {
  const images = attachments.filter(isBotImageAttachment)
  const files = attachments.filter(
    (att) =>
      !isBotImageAttachment(att) &&
      (!excludeHtmlFiles || !isHtmlFileName(att.originalName))
  )
  if (images.length === 0 && files.length === 0) return null

  return (
    <div className={cn("flex flex-col gap-1.5", align === "end" ? "items-end" : "items-start")}>
      {images.length > 0 && (
        <div
          className={cn(
            "flex flex-wrap gap-2",
            align === "end" ? "justify-end" : "justify-start"
          )}
        >
          {images.map((att) => (
            <BotImageThumbnail
              key={att.id}
              scopeId={scopeId}
              attachment={att}
              getCachedImageUrl={getCachedImageUrl}
              loadImageUrl={loadImageUrl}
              downloadAttachment={downloadAttachment}
              onPreview={onPreviewImage}
            />
          ))}
        </div>
      )}
      {files.length > 0 && (
        <div
          className={cn(
            "flex flex-wrap gap-1.5",
            align === "end" ? "justify-end" : "justify-start"
          )}
        >
          {files.map((att) => {
            if (onOpenFile) {
              const src: FileViewerSource = {
                sourceKey: `${sourcePrefix}:${scopeId}:${att.id}`,
                fileName: att.originalName,
                displayPath: att.originalName,
                sizeBytes: att.size,
                onLocateInSheet: onLocateAttachment
                  ? () => onLocateAttachment(att)
                  : undefined,
                readContent: async (format) => {
                  const blob = await downloadAttachment(scopeId, att.id)
                  if (format === "text") return blob.text()
                  const buf = await blob.arrayBuffer()
                  const bytes = new Uint8Array(buf)
                  let binary = ""
                  for (let i = 0; i < bytes.length; i += 0x8000) {
                    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
                  }
                  return btoa(binary)
                },
                downloadOriginal: async () => {
                  const blob = await downloadAttachment(scopeId, att.id)
                  triggerBrowserBlobDownload(blob, att.originalName)
                },
              }
              return <FileArtifactCard key={att.id} source={src} onOpen={onOpenFile} />
            }
            return (
              <BotFileAttachmentChip
                key={att.id}
                scopeId={scopeId}
                attachment={att}
                downloadAttachment={downloadAttachment}
              />
            )
          })}
        </div>
      )}
    </div>
  )
}
