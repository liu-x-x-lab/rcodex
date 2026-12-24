import { copyTextToClipboard } from "@/lib/clipboard-files"
import { BrowserButton, BrowserPermissionBanner, type BrowserAction } from "./html-browser-action"
import * as React from "react"
import {
  Code2Icon,
  CopyIcon,
  CheckIcon,
  DownloadIcon,
  EyeIcon,
  FileCode2Icon,
  MessageSquarePlusIcon,
  MonitorIcon,
  RotateCwIcon,
  ShieldCheckIcon,
  SmartphoneIcon,
  WrapTextIcon,
  XIcon,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import type { BotGroupAttachment } from "@/lib/gateway-api"
import {
  type HtmlArtifactLink,
  extractHtmlArtifactLinks,
  isHtmlFileName,
} from "@/lib/html-artifact-links"

export { type HtmlArtifactLink, extractHtmlArtifactLinks, isHtmlFileName }

export type HtmlPreviewMode = "preview" | "source"
export type HtmlPreviewViewport = "desktop" | "mobile"

/**
 * 隔离沙箱 HTML 预览画布核心内容区（可供宽屏弹窗与文件抽屉共同复用）：
 * - 严格使用 sandbox="allow-scripts" + srcDoc，不授同源与顶层跳转权限；
 * - 独立撑满父容器高度，不套外层 ScrollArea 避免双滚动条。
 */
export function HtmlSandboxPreviewBody({
  htmlContent,
  loading,
  error,
  fileName,
  mode,
  viewport,
  reloadNonce,
  wrapLines = false,
  browser = null,
  downloading = false,
  onSwitchToSource,
  onDownload,
}: {
  htmlContent: string | null
  loading: boolean
  error: string
  fileName: string
  mode: HtmlPreviewMode
  viewport: HtmlPreviewViewport
  reloadNonce: number
  wrapLines?: boolean
  browser?: BrowserAction
  downloading?: boolean
  onSwitchToSource?: () => void
  onDownload?: () => void
}) {
  if (loading) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-3 bg-muted/20 p-5">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Spinner className="size-3.5" />
          <span>正在加载视觉稿内容…</span>
        </div>
        <Skeleton className="h-9 w-64 rounded-lg" />
        <Skeleton className="min-h-0 flex-1 rounded-xl" />
      </div>
    )
  }

  if (error || htmlContent === null) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-6">
        <Empty className="max-w-md border-0">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileCode2Icon />
            </EmptyMedia>
            <EmptyTitle className="text-sm">无法在线预览「{fileName}」</EmptyTitle>
            <EmptyDescription className="text-xs">
              {error || "该视觉稿暂不支持在线预览，请下载后在本地浏览器打开。"}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="flex flex-wrap items-center justify-center gap-2">
            {onSwitchToSource && htmlContent !== null && (
              <Button type="button" size="sm" variant="outline" onClick={onSwitchToSource}>
                <Code2Icon data-icon="inline-start" />
                查看源码
              </Button>
            )}
            <BrowserButton action={browser} mode="fallback" />
            {onDownload && (
              <Button type="button" size="sm" disabled={downloading} onClick={onDownload}>
                {downloading ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <DownloadIcon data-icon="inline-start" />
                )}
                下载到本地查看
              </Button>
            )}
          </EmptyContent>
        </Empty>
      </div>
    )
  }

  if (mode === "source") {
    return (
      <div className="min-h-0 flex-1 overflow-auto bg-background">
        <pre
          className={cn(
            "p-4 font-mono text-xs leading-relaxed text-foreground",
            wrapLines ? "whitespace-pre-wrap break-words" : "whitespace-pre"
          )}
        >
          {htmlContent}
        </pre>
      </div>
    )
  }

  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 items-stretch justify-center overflow-hidden",
        viewport === "mobile" ? "bg-muted/35 p-3 sm:p-5" : "bg-background"
      )}
    >
      <iframe
        key={reloadNonce}
        title={fileName || "HTML 视觉稿沙箱预览"}
        sandbox="allow-scripts"
        srcDoc={htmlContent}
        className={cn(
          "h-full bg-white transition-[width,border-radius] duration-200",
          viewport === "mobile"
            ? "w-[390px] max-w-full rounded-xl border border-border/80 shadow-sm"
            : "w-full border-0"
        )}
      />
    </div>
  )
}

/**
 * 专注宽屏沙箱画布弹窗（方案 C）：
 * - min(94vw, 1200px) × 90vh，零拟物浏览器外壳；
 * - 44px 单行顶栏集成：预览/源码、自适应/390px 窄屏、重载动效、下载、去群里点评与关闭。
 */
export function HtmlPreviewDialog({
  open,
  onOpenChange,
  fileName,
  pathLabel,
  htmlContent,
  loading,
  error,
  browser = null,
  downloading = false,
  onDownload,
  onCommentInGroup,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  fileName: string
  pathLabel?: string
  htmlContent: string | null
  loading: boolean
  error: string
  browser?: BrowserAction
  downloading?: boolean
  onDownload?: () => void
  onCommentInGroup?: (fileName: string) => void
}) {
  const [mode, setMode] = React.useState<HtmlPreviewMode>("preview")
  const [viewport, setViewport] = React.useState<HtmlPreviewViewport>("desktop")
  const [reloadNonce, setReloadNonce] = React.useState(0)
  const [wrapLines, setWrapLines] = React.useState(false)
  const [copied, setCopied] = React.useState(false)

  React.useEffect(() => {
    if (open) {
      setMode("preview")
      setViewport("desktop")
      setReloadNonce((n) => n + 1)
      setCopied(false)
    }
  }, [open, fileName])

  async function handleCopySource() {
    if (!htmlContent) return
    try {
      await copyTextToClipboard(htmlContent)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      // 忽略剪贴板权限拒绝，保持静默
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        staticPresentation
        showCloseButton={false}
        className="flex h-[90vh] w-[min(94vw,1200px)] max-w-[min(94vw,1200px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(94vw,1200px)]"
      >
        <DialogTitle className="sr-only">{fileName || "HTML 视觉稿预览"}</DialogTitle>
        <DialogDescription className="sr-only">
          隔离沙箱交互式预览单文件视觉稿，支持桌面与窄屏视口切换、源码查看与一键回群点评。
        </DialogDescription>

        {/* 单行薄顶栏（44px）：克制承载核心审稿操作，其余空间全归画布 */}
        <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-card px-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <FileCode2Icon className="size-4 shrink-0 text-primary/80" />
            <span className="truncate text-xs font-semibold text-foreground sm:text-[13px]">
              {fileName || "视觉稿预览"}
            </span>
            {pathLabel && pathLabel !== fileName && (
              <span className="hidden truncate font-mono text-[11px] text-muted-foreground md:inline">
                {pathLabel}
              </span>
            )}
            <Tooltip>
              <TooltipTrigger
                render={
                  <Badge
                    variant="secondary"
                    className="hidden shrink-0 cursor-help gap-1 px-1.5 py-0 text-[10px] font-normal text-muted-foreground lg:inline-flex"
                  />
                }
              >
                <ShieldCheckIcon className="size-3" />
                沙箱隔离
              </TooltipTrigger>
              <TooltipContent side="bottom">
                已启用沙箱隔离预览（可正常运行页内交互动效；外部链接及未内联外部资源受限）
              </TooltipContent>
            </Tooltip>
          </div>

          <div className="flex shrink-0 items-center gap-0.5 sm:gap-1.5">
            <ToggleGroup
              variant="outline"
              size="sm"
              spacing={0}
              value={[mode]}
              onValueChange={(values) => {
                const next = values[0] as HtmlPreviewMode | undefined
                if (next === "preview" || next === "source") setMode(next)
              }}
            >
              <ToggleGroupItem value="preview" aria-label="预览">
                <EyeIcon className="size-3" />
                <span className="hidden sm:inline">预览</span>
              </ToggleGroupItem>
              <ToggleGroupItem value="source" aria-label="源码">
                <Code2Icon className="size-3" />
                <span className="hidden sm:inline">源码</span>
              </ToggleGroupItem>
            </ToggleGroup>

            {mode === "preview" && (
              <ToggleGroup
                variant="outline"
                size="sm"
                spacing={0}
                className="hidden sm:inline-flex"
                value={[viewport]}
                onValueChange={(values) => {
                  const next = values[0] as HtmlPreviewViewport | undefined
                  if (next === "desktop" || next === "mobile") setViewport(next)
                }}
              >
                <ToggleGroupItem value="desktop" title="自适应宽屏">
                  <MonitorIcon className="size-3" />
                  <span className="hidden md:inline">自适应</span>
                </ToggleGroupItem>
                <ToggleGroupItem value="mobile" title="390px 窄屏预览">
                  <SmartphoneIcon className="size-3" />
                  <span className="hidden md:inline">390px</span>
                </ToggleGroupItem>
              </ToggleGroup>
            )}

            {mode === "preview" && htmlContent !== null && !loading && !error && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label="重载视觉稿"
                      onClick={() => setReloadNonce((n) => n + 1)}
                    />
                  }
                >
                  <RotateCwIcon className="size-3.5" />
                </TooltipTrigger>
                <TooltipContent side="bottom">重载画布（重播入场动效）</TooltipContent>
              </Tooltip>
            )}

            {mode === "source" && (
              <>
                <Button
                  type="button"
                  size="xs"
                  aria-label="换行"
                  variant={wrapLines ? "secondary" : "ghost"}
                  onClick={() => setWrapLines((v) => !v)}
                >
                  <WrapTextIcon className="size-3" />
                  <span className="hidden sm:inline">换行</span>
                </Button>
                {htmlContent !== null && (
                  <Button type="button" size="xs" variant="ghost" aria-label="复制" onClick={handleCopySource}>
                    {copied ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
                    <span className="hidden sm:inline">{copied ? "已复制" : "复制"}</span>
                  </Button>
                )}
              </>
            )}

            <BrowserButton action={browser} />
            {onDownload && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      aria-label="下载"
                      disabled={downloading}
                      onClick={onDownload}
                    />
                  }
                >
                  {downloading ? (
                    <Spinner className="size-3" />
                  ) : (
                    <DownloadIcon className="size-3" />
                  )}
                  <span className="hidden sm:inline">下载</span>
                </TooltipTrigger>
                <TooltipContent side="bottom">下载到本地</TooltipContent>
              </Tooltip>
            )}

            {onCommentInGroup && (
              <Button
                type="button"
                size="xs"
                onClick={() => onCommentInGroup(fileName)}
                className="gap-1"
              >
                <MessageSquarePlusIcon className="size-3" />
                <span className="hidden sm:inline">去群里点评</span>
                <span className="sm:hidden">点评</span>
              </Button>
            )}

            <DialogClose
              render={
                <Button type="button" size="icon-xs" variant="ghost" aria-label="关闭预览" />
              }
            >
              <XIcon className="size-3.5" />
            </DialogClose>
          </div>
        </header>

        <BrowserPermissionBanner action={browser} close={() => onOpenChange(false)} download={onDownload} downloading={downloading} />
        <HtmlSandboxPreviewBody
          browser={browser}
          htmlContent={htmlContent}
          loading={loading}
          error={error}
          fileName={fileName}
          mode={mode}
          viewport={viewport}
          reloadNonce={reloadNonce}
          wrapLines={wrapLines}
          downloading={downloading}
          onSwitchToSource={() => setMode("source")}
          onDownload={onDownload}
        />
      </DialogContent>
    </Dialog>
  )
}

/**
 * 群消息轻量视觉稿入口卡（0 iframe 常驻，不抢滚动，点击 1 步拉开专注宽屏画布）。
 */
export function BotGroupHtmlArtifactCards({
  links,
  htmlAttachments = [],
  onPreviewLink,
  onDownloadLink,
  onPreviewAttachment,
  onDownloadAttachment,
}: {
  links: HtmlArtifactLink[]
  htmlAttachments?: BotGroupAttachment[]
  onPreviewLink: (href: string, label: string) => void
  onDownloadLink?: (href: string, label: string) => void
  onPreviewAttachment?: (attachment: BotGroupAttachment) => void
  onDownloadAttachment?: (attachment: BotGroupAttachment) => void
}) {
  if (links.length === 0 && htmlAttachments.length === 0) return null

  return (
    <div aria-label="交互式视觉稿" className="mt-1 flex flex-col gap-1.5">
      {links.map((item) => (
        <div
          key={item.href}
          className="flex min-h-[54px] items-center justify-between gap-3 rounded-xl border border-border/75 bg-card/90 px-3 py-2 shadow-2xs transition-colors hover:border-foreground/20"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-primary/20 bg-primary/8 text-primary">
              <FileCode2Icon className="size-4" />
            </div>
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-xs font-semibold text-foreground">
                {item.fileName}
              </span>
              <span className="truncate font-mono text-[11px] text-muted-foreground">
                {item.displayPath}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              variant="secondary"
              onClick={() => onPreviewLink(item.href, item.fileName)}
            >
              <EyeIcon data-icon="inline-start" />
              交互预览
            </Button>
            {onDownloadLink && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={`下载 ${item.fileName}`}
                      onClick={() => onDownloadLink(item.href, item.fileName)}
                    />
                  }
                >
                  <DownloadIcon className="size-3.5" />
                </TooltipTrigger>
                <TooltipContent side="top">下载到本地</TooltipContent>
              </Tooltip>
            )}
          </div>
        </div>
      ))}

      {htmlAttachments.map((att) => (
        <div
          key={att.id}
          className="flex min-h-[54px] items-center justify-between gap-3 rounded-xl border border-border/75 bg-card/90 px-3 py-2 shadow-2xs transition-colors hover:border-foreground/20"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-primary/20 bg-primary/8 text-primary">
              <FileCode2Icon className="size-4" />
            </div>
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-xs font-semibold text-foreground">
                {att.originalName}
              </span>
              <span className="truncate text-[11px] text-muted-foreground">
                HTML 交互视觉稿
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {onPreviewAttachment && (
              <Button
                type="button"
                size="xs"
                variant="secondary"
                onClick={() => onPreviewAttachment(att)}
              >
                <EyeIcon data-icon="inline-start" />
                交互预览
              </Button>
            )}
            {onDownloadAttachment && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={`下载 ${att.originalName}`}
                      onClick={() => onDownloadAttachment(att)}
                    />
                  }
                >
                  <DownloadIcon className="size-3.5" />
                </TooltipTrigger>
                <TooltipContent side="top">下载到本地</TooltipContent>
              </Tooltip>
            )}
          </div>
        </div>
      ))}
    </div>
  )
}
