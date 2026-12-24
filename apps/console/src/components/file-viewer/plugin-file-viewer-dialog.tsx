import { ConsoleErrorBoundary } from "@/components/console-error-boundary"
import { copyTextToClipboard } from "@/lib/clipboard-files"
import * as React from "react"
import {
  CheckIcon,
  ChevronDownIcon,
  Code2Icon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  FileCode2Icon,
  FolderSearchIcon,
  Maximize2Icon,
  Minimize2Icon,
  RotateCwIcon,
  SaveIcon,
  Settings2Icon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  WrapTextIcon,
  XIcon,
} from "lucide-react"
import {
  PluginFileViewerSurface,
  type PluginFileViewerSurfaceHandle,
  type ViewerSurfaceMode,
} from "@/components/file-viewer/plugin-file-viewer-surface"
import { PluginSettingsDialog } from "@/components/plugins/plugin-settings-dialog"
import { Badge } from "@/components/ui/badge"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { toast } from "@/components/ui/toast"
import { useRequestEpoch } from "@/hooks/use-request-epoch"
import type { FileViewerSource } from "@/lib/file-content-source"
import { canWriteViewerFile, accessibleViewers } from "@/lib/file-viewer-access"
import { isAbortError } from "@/lib/gateway-api"
import {
  matchFileViewers,
  resolvePreferredViewer,
  setDefaultViewerPreference,
  usePluginFileViewers,
  type MatchedFileViewer,
} from "@/lib/file-viewer-registry"
import type { PluginView } from "@/lib/plugins-api"
import { cn } from "@/lib/utils"

function formatTrustBadge(viewer: MatchedFileViewer["viewer"]) {
  if (viewer.effectiveMode === "offline") {
    return {
      label: "离线沙箱",
      tooltip: "纯本地内置渲染，无外部网络请求",
      className: "bg-success-soft text-success-foreground border-transparent",
      icon: ShieldCheckIcon,
    }
  }
  if (viewer.effectiveMode === "self-hosted") {
    return {
      label: `内网引擎 · ${viewer.effectiveOrigin || "未配置"}`,
      tooltip: "内容将发送至管理员配置的内网自建服务渲染",
      className: "bg-info-soft text-info-foreground border-transparent",
      icon: ShieldCheckIcon,
    }
  }
  return {
    label: `外部服务 · ${viewer.effectiveOrigin || "diagrams.net"}`,
    tooltip: "注意：打开文件时会将内容发送至外部在线服务进行渲染",
    className: "bg-warning-soft text-warning-foreground border-transparent",
    icon: ShieldAlertIcon,
  }
}

export function PluginFileViewerDialog({
  open,
  onOpenChange,
  source: requestedSource,
  initialViewerKey,
  initialMode = "canvas",
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  source: FileViewerSource | null
  initialViewerKey?: string
  initialMode?: ViewerSurfaceMode
}) {
  const { plugins, refresh } = usePluginFileViewers()
  const surfaceRef = React.useRef<PluginFileViewerSurfaceHandle | null>(null)
  const archiveEpoch = useRequestEpoch()
  const copyingRef = React.useRef<FileViewerSource | null>(null)
  const [archiving, setArchiving] = React.useState(false)
  const [archive, setArchive] = React.useState<{ from: FileViewerSource; copy: FileViewerSource } | null>(null)
  const source = archive && archive.from === requestedSource ? archive.copy : requestedSource

  const [selectedKey, setSelectedKey] = React.useState<string | undefined>(initialViewerKey)
  const [viewMode, setViewMode] = React.useState<ViewerSurfaceMode>(initialMode)
  const [fullscreen, setFullscreen] = React.useState(false)
  const [wrapLines, setWrapLines] = React.useState(false)
  const [copied, setCopied] = React.useState(false)
  const [downloading, setDownloading] = React.useState(false)
  const [exporting, setExporting] = React.useState(false)
  const [isDirty, setIsDirty] = React.useState(false)
  const [savingFile, setSavingFile] = React.useState(false)
  const [confirmDiscardOpen, setConfirmDiscardOpen] = React.useState(false)
  const [settingsPlugin, setSettingsPlugin] = React.useState<PluginView | null>(null)

  React.useEffect(() => {
    if (!open) return
    setSelectedKey(initialViewerKey)
    setViewMode(initialMode)
    setFullscreen(false)
    setCopied(false)
    setExporting(false)
    setIsDirty(false)
    setSavingFile(false)
    setConfirmDiscardOpen(false)
  }, [open, requestedSource?.sourceKey, initialViewerKey, initialMode])

  React.useLayoutEffect(() => {
    setArchive(null)
    setArchiving(false)
    return () => {
      archiveEpoch.cancel()
      copyingRef.current = null
    }
  }, [archiveEpoch, open, requestedSource?.sourceKey])

  const matchResult = React.useMemo(
    () => (source ? matchFileViewers(source.fileName, plugins) : null),
    [source, plugins]
  )

  const enabledMatches = React.useMemo(
    () => accessibleViewers(matchResult?.enabledMatches ?? [], source?.accessMode),
    [matchResult, source?.accessMode]
  )
  const activeViewer = React.useMemo(() => {
    if (!source) return null
    return enabledMatches.find(item => item.key === selectedKey)
      ?? resolvePreferredViewer(source.fileName, enabledMatches)
  }, [source, enabledMatches, selectedKey])

  if (!source) return null

  const effectiveViewMode: ViewerSurfaceMode = activeViewer ? viewMode : "source"
  const trust = activeViewer ? formatTrustBadge(activeViewer.viewer) : null
  const TrustIcon = trust?.icon ?? ShieldCheckIcon
  const exportsList = activeViewer?.viewer.exports ?? []
  const readonly = source.accessMode === "referenced-readonly"
  const canEditWriteback = canWriteViewerFile(source, activeViewer)

  const handleDialogOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && isDirty) {
      setConfirmDiscardOpen(true)
      return
    }
    onOpenChange(nextOpen)
  }

  async function handleCopySource() {
    const content = surfaceRef.current?.getTextContent()
    if (!content) return
    try {
      await copyTextToClipboard(content)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      toast.add({ title: "复制失败", type: "error" })
    }
  }

  async function handleDownloadOriginal() {
    if (!source || downloading) return
    setDownloading(true)
    try {
      await source.downloadOriginal()
    } catch (err) {
      toast.add({
        title: "下载失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setDownloading(false)
    }
  }

  async function handleArchive() {
    if (!requestedSource || !source?.archiveToDeliverables || copyingRef.current) return
    const request = archiveEpoch.begin()
    copyingRef.current = source
    setArchiving(true)
    try {
      const copy = await source.archiveToDeliverables()
      if (!request.isCurrent()) return
      setArchive({ from: requestedSource, copy })
      toast.add({ title: "已复制到本群交付目录", type: "success" })
    } catch (err) {
      if (!request.isCurrent() || isAbortError(err)) return
      toast.add({
        title: "复制到本群交付目录失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      if (request.isCurrent()) {
        copyingRef.current = null
        setArchiving(false)
      }
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={handleDialogOpenChange}>
        <DialogContent
          showCloseButton={false}
          className={cn(
            "flex flex-col gap-0 overflow-hidden p-0",
            fullscreen
              ? "h-screen w-screen max-w-none rounded-none sm:max-w-none"
              : "h-[90vh] w-[min(94vw,1280px)] max-w-[min(94vw,1280px)] sm:max-w-[min(94vw,1280px)]"
          )}
        >
          <DialogTitle className="sr-only">{source.fileName}</DialogTitle>
          <DialogDescription className="sr-only">
            插件隔离沙箱文件预览与导出窗口
          </DialogDescription>

          {/* 44px 单行薄顶栏 */}
          <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-card px-3 sm:px-4">
            <div className="flex min-w-0 items-center gap-2">
              <FileCode2Icon className="size-4 shrink-0 text-primary/80" />
              <span className="truncate text-xs font-semibold text-foreground sm:text-[13px]">
                {source.fileName}
              </span>
              {readonly && <Badge variant="secondary" className="shrink-0">群外只读</Badge>}
              {canEditWriteback && isDirty && (
                <span
                  title="内容尚未保存"
                  className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300"
                >
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-amber-500" />
                  未保存
                </span>
              )}
              {source.displayPath && source.displayPath !== source.fileName && (
                <span className="hidden max-w-52 truncate font-mono text-[11px] text-muted-foreground xl:inline">
                  {source.displayPath}
                </span>
              )}

              {enabledMatches.length > 0 && (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        className="h-6 gap-1 px-2 text-[11px]"
                      />
                    }
                  >
                    <span className="max-w-32 truncate">
                      {effectiveViewMode === "source"
                        ? "源码"
                        : activeViewer?.viewer.title || "选择打开方式"}
                    </span>
                    <ChevronDownIcon className="size-3 text-muted-foreground" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-56">
                    {enabledMatches.map((item) => (
                      <DropdownMenuItem
                        key={item.key}
                        onClick={() => {
                          setSelectedKey(item.key)
                          setViewMode("canvas")
                          if (enabledMatches.length >= 2 && matchResult?.matchedExtension) {
                            setDefaultViewerPreference(matchResult.matchedExtension, item.key)
                          }
                        }}
                      >
                        <CheckIcon
                          className={
                            effectiveViewMode === "canvas" && activeViewer?.key === item.key
                              ? "opacity-100"
                              : "opacity-0"
                          }
                        />
                        <span className="truncate">{item.viewer.title}</span>
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => setViewMode("source")}>
                      <CheckIcon
                        className={effectiveViewMode === "source" ? "opacity-100" : "opacity-0"}
                      />
                      <span>纯文本 / 源码</span>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}

              {trust && effectiveViewMode === "canvas" && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Badge
                        variant="secondary"
                        className={cn(
                          "hidden shrink-0 cursor-help gap-1 px-1.5 py-0 text-[10px] font-medium lg:inline-flex",
                          trust.className
                        )}
                      />
                    }
                  >
                    <TrustIcon className="size-3" />
                    <span>{trust.label}</span>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">{trust.tooltip}</TooltipContent>
                </Tooltip>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {readonly && source.archiveToDeliverables && (
                <Button type="button" size="xs" variant="outline" disabled={archiving} onClick={() => void handleArchive()}>
                  {archiving ? <Spinner className="size-3.5" /> : <CopyIcon className="size-3.5" />}
                  复制到本群交付目录
                </Button>
              )}
              {source.onLocateInSheet && archive?.copy === source && (
                <Button type="button" size="xs" variant="outline" onClick={source.onLocateInSheet}>
                  <FolderSearchIcon className="size-3.5" />
                  在文件抽屉中定位
                </Button>
              )}
              {activeViewer && (
                <ToggleGroup
                  value={[effectiveViewMode]}
                  onValueChange={(vals) => {
                    const next = vals[vals.length - 1]
                    if (next === "canvas" || next === "source") {
                      setViewMode(next)
                    }
                  }}
                  variant="outline"
                  size="sm"
                >
                  <ToggleGroupItem value="canvas" className="h-7 gap-1 px-2 text-xs">
                    <EyeIcon className="size-3.5" />
                    <span className="hidden sm:inline">画布</span>
                  </ToggleGroupItem>
                  <ToggleGroupItem value="source" className="h-7 gap-1 px-2 text-xs">
                    <Code2Icon className="size-3.5" />
                    <span className="hidden sm:inline">源码</span>
                  </ToggleGroupItem>
                </ToggleGroup>
              )}

              {effectiveViewMode === "source" && (
                <>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          size="icon-xs"
                          variant={wrapLines ? "secondary" : "ghost"}
                          aria-label="切换自动换行"
                          onClick={() => setWrapLines((v) => !v)}
                        />
                      }
                    >
                      <WrapTextIcon className="size-3.5" />
                    </TooltipTrigger>
                    <TooltipContent side="bottom">自动换行</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost"
                          aria-label="复制源码"
                          onClick={() => void handleCopySource()}
                        />
                      }
                    >
                      {copied ? (
                        <CheckIcon className="size-3.5 text-success-foreground" />
                      ) : (
                        <CopyIcon className="size-3.5" />
                      )}
                    </TooltipTrigger>
                    <TooltipContent side="bottom">复制源码</TooltipContent>
                  </Tooltip>
                </>
              )}

              {effectiveViewMode === "canvas" && canEditWriteback && (
                <Button
                  type="button"
                  size="xs"
                  variant={isDirty ? "default" : "outline"}
                  disabled={!isDirty || savingFile}
                  onClick={() => void surfaceRef.current?.saveFile()}
                  className="h-7 gap-1 px-2 text-xs"
                >
                  {savingFile ? (
                    <Spinner className="size-3" />
                  ) : (
                    <SaveIcon className="size-3.5" />
                  )}
                  <span>保存</span>
                </Button>
              )}

              {effectiveViewMode === "canvas" && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        aria-label="重载画布"
                        onClick={() => surfaceRef.current?.reload()}
                      />
                    }
                  >
                    <RotateCwIcon className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent side="bottom">重载画布</TooltipContent>
                </Tooltip>
              )}

              {effectiveViewMode === "canvas" && exportsList.length > 0 ? (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={exporting}
                        className="h-7 gap-1 px-2 text-xs"
                      />
                    }
                  >
                    {exporting ? (
                      <Spinner className="size-3" />
                    ) : (
                      <DownloadIcon className="size-3.5" />
                    )}
                    <span className="hidden sm:inline">导出</span>
                    <ChevronDownIcon className="size-3 text-muted-foreground" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-48">
                    {exportsList.includes("png") && (
                      <DropdownMenuItem
                        onClick={() => surfaceRef.current?.exportFile("png")}
                      >
                        <DownloadIcon />
                        <span>导出为 PNG</span>
                      </DropdownMenuItem>
                    )}
                    {exportsList.includes("svg") && (
                      <DropdownMenuItem
                        onClick={() => surfaceRef.current?.exportFile("svg")}
                      >
                        <DownloadIcon />
                        <span>导出为 SVG</span>
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => void handleDownloadOriginal()}>
                      <DownloadIcon />
                      <span>下载原文件</span>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={downloading}
                  onClick={() => void handleDownloadOriginal()}
                  className="h-7 gap-1 px-2 text-xs"
                >
                  {downloading ? (
                    <Spinner className="size-3" />
                  ) : (
                    <DownloadIcon className="size-3.5" />
                  )}
                  <span className="hidden sm:inline">下载</span>
                </Button>
              )}

              {activeViewer && (activeViewer.plugin.settingsSchema?.length ?? 0) > 0 && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        aria-label="插件设置"
                        onClick={() => setSettingsPlugin(activeViewer.plugin)}
                      />
                    }
                  >
                    <Settings2Icon className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent side="bottom">插件设置</TooltipContent>
                </Tooltip>
              )}

              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={fullscreen ? "退出全屏" : "全屏"}
                      onClick={() => setFullscreen((v) => !v)}
                    />
                  }
                >
                  {fullscreen ? (
                    <Minimize2Icon className="size-3.5" />
                  ) : (
                    <Maximize2Icon className="size-3.5" />
                  )}
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  {fullscreen ? "还原窗口" : "全屏预览"}
                </TooltipContent>
              </Tooltip>

              <DialogClose
                render={
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label="关闭预览"
                  />
                }
              >
                <XIcon className="size-4" />
              </DialogClose>
            </div>
          </header>

          <ConsoleErrorBoundary
            scope="panel"
            variant="panel"
            resetKeys={[open, source.sourceKey, activeViewer?.key ?? ""]}
            fallbackActionLabel="关闭"
            onFallbackAction={() => handleDialogOpenChange(false)}
          >
          <PluginFileViewerSurface
            key={source.sourceKey}
            ref={surfaceRef}
            source={source}
            matchedViewer={activeViewer}
            viewMode={effectiveViewMode}
            wrapLines={wrapLines}
            onViewModeChange={setViewMode}
            onAfterFallbackOffline={() => void refresh()}
            onExportPendingChange={setExporting}
            onDirtyChange={setIsDirty}
            onSavingChange={setSavingFile}
          />
          </ConsoleErrorBoundary>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmDiscardOpen} onOpenChange={setConfirmDiscardOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>放弃未保存的修改？</AlertDialogTitle>
            <AlertDialogDescription>
              关闭预览窗口后，当前未保存的编辑内容将丢失。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>继续编辑</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setConfirmDiscardOpen(false)
                setIsDirty(false)
                onOpenChange(false)
              }}
            >
              放弃并关闭
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <PluginSettingsDialog
        plugin={settingsPlugin}
        onOpenChange={(next) => {
          if (!next) setSettingsPlugin(null)
        }}
        onSaved={async () => {
          await refresh()
          surfaceRef.current?.reload()
        }}
      />
    </>
  )
}
