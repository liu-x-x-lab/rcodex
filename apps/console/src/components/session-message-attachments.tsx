import * as React from "react"
import { FileIcon, ImageIcon, ZoomInIcon } from "lucide-react"
import { FileArtifactCard } from "@/components/file-viewer/file-artifact-card"
import type { FileOpenActionRequest } from "@/components/file-viewer/file-context-menu"
import { Spinner } from "@/components/ui/spinner"
import {
  createSessionFileSource,
  type FileViewerSource,
} from "@/lib/file-content-source"
import { cn } from "@/lib/utils"
import { getActiveRemoteNode, subscribeRemoteNodeSelection } from "@/lib/remote-node-selection"
import { sessionsApi, type SessionMessageAttachment } from "@/lib/sessions-api"

const MAX_IMAGE_CACHE_ENTRIES = 60
const sessionImageCache = new Map<string, string>()

subscribeRemoteNodeSelection(() => {
  for (const url of sessionImageCache.values()) URL.revokeObjectURL(url)
  sessionImageCache.clear()
})

function getCachedImageUrl(cacheKey: string): string | undefined {
  const existing = sessionImageCache.get(cacheKey)
  if (!existing) return undefined
  // LRU：命中后移至队尾
  sessionImageCache.delete(cacheKey)
  sessionImageCache.set(cacheKey, existing)
  return existing
}

function putCachedImageUrl(cacheKey: string, url: string) {
  if (sessionImageCache.has(cacheKey)) {
    sessionImageCache.delete(cacheKey)
  }
  sessionImageCache.set(cacheKey, url)
  while (sessionImageCache.size > MAX_IMAGE_CACHE_ENTRIES) {
    const oldest = sessionImageCache.entries().next().value as [string, string] | undefined
    if (!oldest) break
    sessionImageCache.delete(oldest[0])
    try {
      URL.revokeObjectURL(oldest[1])
    } catch {
      // 忽略释放异常
    }
  }
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return ""
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function SessionImageThumb({
  sessionId,
  attachment,
  onPreview,
}: {
  sessionId: string
  attachment: SessionMessageAttachment
  onPreview: (url: string, name: string) => void
}) {
  const cacheKey = `${sessionId}::${attachment.relativePath}`
  const [src, setSrc] = React.useState<string | null>(() => getCachedImageUrl(cacheKey) ?? null)
  const [failed, setFailed] = React.useState(false)

  React.useEffect(() => {
    if (!attachment.relativePath) {
      setFailed(true)
      return
    }
    const cached = getCachedImageUrl(cacheKey)
    if (cached) {
      setSrc(cached)
      setFailed(false)
      return
    }
    let alive = true
    const scope = getActiveRemoteNode().signal
    setFailed(false)
    sessionsApi
      .fetchImageBlob(sessionId, attachment.relativePath, true)
      .then((blob) => {
        if (!alive || scope.aborted) return
        const url = URL.createObjectURL(blob)
        putCachedImageUrl(cacheKey, url)
        setSrc(url)
      })
      .catch(() => {
        if (alive) setFailed(true)
      })
    return () => {
      alive = false
    }
  }, [sessionId, attachment.relativePath, cacheKey])

  if (failed) {
    return (
      <div
        className="inline-flex max-w-56 items-center gap-1.5 rounded-lg border border-border/60 bg-background/70 px-2.5 py-1.5 text-xs text-muted-foreground"
        title={attachment.originalName}
      >
        <ImageIcon className="size-3.5 shrink-0" />
        <span className="truncate">{attachment.originalName}</span>
      </div>
    )
  }

  return (
    <button
      type="button"
      disabled={!src}
      onClick={() => {
        if (src) onPreview(src, attachment.originalName)
      }}
      className="group relative flex h-28 min-w-28 max-w-64 items-center justify-center overflow-hidden rounded-lg border border-border/60 bg-background/60 transition-opacity hover:opacity-95 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
      title={`点击放大预览：${attachment.originalName}`}
    >
      {src ? (
        <>
          <img
            src={src}
            alt={attachment.originalName}
            loading="lazy"
            className="h-full w-auto max-w-full object-contain"
          />
          <span className="pointer-events-none absolute right-1.5 bottom-1.5 inline-flex size-6 items-center justify-center rounded-md bg-background/92 text-foreground opacity-0 shadow-xs transition-opacity group-hover:opacity-100">
            <ZoomInIcon className="size-3.5" />
          </span>
        </>
      ) : (
        <span className="flex items-center gap-1.5 px-3 text-xs text-muted-foreground">
          <Spinner className="size-3.5" />
          加载中…
        </span>
      )}
    </button>
  )
}

export function SessionMessageAttachments({
  sessionId,
  attachments,
  align = "end",
  onPreviewImage,
  onOpenFile,
  onLocateFile,
}: {
  sessionId: string
  attachments: SessionMessageAttachment[]
  align?: "start" | "end"
  onPreviewImage: (url: string, name: string) => void
  onOpenFile?: (source: FileViewerSource, req: FileOpenActionRequest) => void
  onLocateFile?: (relativePath: string) => void
}) {
  if (!attachments || attachments.length === 0) return null
  const images = attachments.filter((att) => att.kind === "image")
  const files = attachments.filter((att) => att.kind !== "image")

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
            <SessionImageThumb
              key={att.id}
              sessionId={sessionId}
              attachment={att}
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
            if (onOpenFile && att.relativePath) {
              const source = createSessionFileSource({
                sessionId,
                relativePath: att.relativePath,
                fileName: att.originalName,
                sizeBytes: att.size,
                onLocateInSheet: onLocateFile
                  ? () => onLocateFile(att.relativePath)
                  : undefined,
              })
              return (
                <FileArtifactCard
                  key={att.id}
                  source={source}
                  onOpen={onOpenFile}
                />
              )
            }
            return (
              <div
                key={att.id}
                className="inline-flex max-w-60 items-center gap-1.5 rounded-lg border border-border/60 bg-background/70 px-2.5 py-1 text-xs text-muted-foreground"
                title={att.originalName}
              >
                <FileIcon className="size-3.5 shrink-0" />
                <span className="truncate text-foreground/85">{att.originalName}</span>
                {att.size > 0 && (
                  <span className="shrink-0 text-[11px] text-muted-foreground/75">
                    {formatBytes(att.size)}
                  </span>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
