import * as React from "react"
import { FileIcon, ImageOffIcon, XIcon, ZoomInIcon } from "lucide-react"
import {
  extractClipboardFiles,
  isPendingImageFile,
  shouldPreventDefaultOnFilePaste,
} from "@/lib/clipboard-files"
import { cn } from "@/lib/utils"

export { extractClipboardFiles, isPendingImageFile, shouldPreventDefaultOnFilePaste }

export interface PendingImagePreviewPayload {
  url: string
  name: string
  size?: number
  file: File
}

function formatPendingFileSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return ""
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function PendingAttachmentItem({
  file,
  onRemove,
  onPreviewImage,
}: {
  file: File
  onRemove: () => void
  onPreviewImage?: (payload: PendingImagePreviewPayload) => void
}) {
  const isImage = isPendingImageFile(file)
  const [previewUrl, setPreviewUrl] = React.useState("")
  const [decodeFailed, setDecodeFailed] = React.useState(false)

  React.useEffect(() => {
    setDecodeFailed(false)
    if (!isImage) {
      setPreviewUrl("")
      return
    }
    const url = URL.createObjectURL(file)
    setPreviewUrl(url)
    return () => {
      URL.revokeObjectURL(url)
    }
  }, [file, isImage])

  if (isImage && previewUrl && !decodeFailed) {
    return (
      <div className="group relative size-14 shrink-0 overflow-hidden rounded-xl border border-border/75 bg-muted/40 shadow-2xs">
        <button
          type="button"
          onClick={() =>
            onPreviewImage?.({
              url: previewUrl,
              name: file.name || "图片预览",
              size: file.size,
              file,
            })
          }
          className="block size-full cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          title={file.name ? `点击预览：${file.name}` : "点击预览图片"}
          aria-label={`预览图片 ${file.name || "附件"}`}
        >
          <img
            src={previewUrl}
            alt={file.name || "待发送图片"}
            onError={() => setDecodeFailed(true)}
            className="size-full object-cover transition-transform duration-150 group-hover:scale-105"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
          >
            <ZoomInIcon className="size-4 text-white drop-shadow-xs" />
          </span>
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onRemove()
          }}
          className="absolute top-1 right-1 z-10 flex size-4.5 items-center justify-center rounded-full bg-background/90 text-foreground shadow-xs ring-1 ring-border/70 transition-colors hover:bg-[var(--destructive-soft)] hover:text-destructive"
          aria-label={`移除附件 ${file.name}`}
        >
          <XIcon className="size-2.5" />
        </button>
      </div>
    )
  }

  return (
    <div className="flex max-w-56 items-center gap-2 rounded-xl border border-border/70 bg-muted/45 py-1.5 pr-1.5 pl-2.5 text-xs">
      {isImage && decodeFailed ? (
        <ImageOffIcon className="size-4 shrink-0 text-muted-foreground" />
      ) : (
        <FileIcon className="size-3.5 shrink-0 text-muted-foreground" />
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium text-foreground">{file.name}</div>
        {file.size > 0 && (
          <div className="text-[10px] text-muted-foreground tabular-nums">
            {formatPendingFileSize(file.size)}
          </div>
        )}
      </div>
      <button
        type="button"
        onClick={onRemove}
        className="shrink-0 rounded-md p-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        aria-label={`移除附件 ${file.name}`}
      >
        <XIcon className="size-3.5" />
      </button>
    </div>
  )
}

/**
 * 统一的输入栏待发附件预览条：
 * - 图片渲染 56×56 圆角缩略图，支持点击/键盘打开大图预览与右上角独立移除；
 * - 解码失败与非图片文件平滑降级为紧凑文件条，不阻断删除或发送。
 */
export function PendingAttachmentsStrip({
  files,
  onRemove,
  onPreviewImage,
  className,
}: {
  files: File[]
  onRemove: (index: number, file: File) => void
  onPreviewImage?: (payload: PendingImagePreviewPayload) => void
  className?: string
}) {
  if (files.length === 0) return null

  return (
    <div className={cn("mb-2 flex flex-wrap items-center gap-2", className)}>
      {files.map((file, idx) => (
        <PendingAttachmentItem
          key={`${file.name}-${file.size}-${file.lastModified}-${idx}`}
          file={file}
          onRemove={() => onRemove(idx, file)}
          onPreviewImage={onPreviewImage}
        />
      ))}
    </div>
  )
}
