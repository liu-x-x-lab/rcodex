import { tryLocalFileOpen } from "@/lib/botgroup-file-action"
import { canOpenFileWithSystemApp, openFileInDesktop } from "@/lib/desktop-file-actions"
import * as React from "react"
import { ChevronDownIcon, DownloadIcon, EyeIcon, FileIcon, MonitorIcon } from "lucide-react"
import {
  FileContextMenu,
  FileOpenWithDropdown,
  useFileMenuState,
  type FileOpenActionRequest,
} from "@/components/file-viewer/file-context-menu"
import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/toast"
import type { FileActionSource } from "@/lib/file-viewer-source"
import { cn } from "@/lib/utils"

function formatBytes(bytes?: number | null): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return ""
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * 统一文件交付卡：
 * - 命中已启用 fileViewer 时右侧呈现分体主按钮 `[用 <Title> 打开 | ▾]`；
 * - 未命中插件时直接支持下载，同时整卡支持右键呼出完整「打开方式」菜单。
 */
export function FileArtifactCard<TSource extends FileActionSource>({
  source,
  onOpen,
  className,
}: {
  source: TSource
  onOpen: (source: TSource, req: FileOpenActionRequest) => void
  className?: string
}) {
  const { preferred, desktopDefault } = useFileMenuState(source)

  const handleOpen = React.useCallback(
    (req: FileOpenActionRequest) => {
      onOpen(source, req)
    },
    [onOpen, source]
  )

  const handleDownload = React.useCallback(() => {
    void source.downloadOriginal().catch((err) => {
      toast.add({
        title: "下载文件失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    })
  }, [source])

  const activeSource = React.useRef<TSource | null>(source)
  React.useLayoutEffect(() => {
    activeSource.current = source
    return () => { activeSource.current = null }
  }, [source])

  const openDefault = async () => {
    const current = () => activeSource.current === source
    if (!desktopDefault && preferred) return handleOpen({ kind: "viewer", match: preferred })
    try {
      if (source.resolveDesktopTarget && canOpenFileWithSystemApp(source.fileName)) {
        await openFileInDesktop("default", source.resolveDesktopTarget)
        return
      }
      if (await tryLocalFileOpen(source, current) || !current()) return
      if (preferred) handleOpen({ kind: "viewer", match: preferred })
      else handleDownload()
    } catch (error) {
      if (!current() || (error instanceof Error && error.name === "AbortError")) return
      toast.add({ title: "无法在本机打开文件", description: error instanceof Error ? error.message : "请稍后重试", type: "error" })
    }
  }

  const sizeLabel = formatBytes(source.sizeBytes)

  return (
    <FileContextMenu source={source} onOpen={handleOpen}>
      <div
        className={cn(
          "inline-flex max-w-full items-center gap-2 rounded-lg border border-border/70 bg-background/80 px-2.5 py-1.5 text-xs transition-colors hover:border-border",
          className
        )}
      >
        <button
          type="button"
          onClick={openDefault}
          title={source.displayPath || source.fileName}
          className="flex min-w-0 items-center gap-1.5 text-left focus-visible:outline-none"
        >
          <FileIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="max-w-44 truncate font-medium text-foreground">
            {source.fileName}
          </span>
          {sizeLabel && (
            <span className="shrink-0 text-[11px] text-muted-foreground/80">
              {sizeLabel}
            </span>
          )}
        </button>

        {preferred || desktopDefault ? (
          <div className="inline-flex shrink-0 items-center overflow-hidden rounded-md border border-border/70 bg-card">
            <button
              type="button"
              onClick={openDefault}
              className="inline-flex h-6 items-center gap-1 px-2 text-[11px] font-medium text-foreground transition-colors hover:bg-accent"
            >
              {desktopDefault ? <MonitorIcon className="size-3 text-primary" /> : <EyeIcon className="size-3 text-primary" />}
              <span className="max-w-28 truncate">{desktopDefault ? "本机默认应用" : preferred?.viewer.title}</span>
            </button>
            <FileOpenWithDropdown
              source={source}
              onOpen={handleOpen}
              trigger={
                <button
                  type="button"
                  aria-label="选择其他打开方式"
                  className="inline-flex h-6 items-center border-l border-border/70 px-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <ChevronDownIcon className="size-3" />
                </button>
              }
            />
          </div>
        ) : (
          <div className="inline-flex shrink-0 items-center gap-0.5">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={handleDownload}
              className="h-6 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
            >
              <DownloadIcon className="size-3" />
              <span>下载</span>
            </Button>
            <FileOpenWithDropdown
              source={source}
              onOpen={handleOpen}
              trigger={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label="选择打开方式"
                  className="size-6 text-muted-foreground hover:text-foreground"
                >
                  <ChevronDownIcon className="size-3" />
                </Button>
              }
            />
          </div>
        )}
      </div>
    </FileContextMenu>
  )
}
