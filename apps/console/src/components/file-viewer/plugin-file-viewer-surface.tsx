import * as React from "react"
import {
  AlertTriangleIcon,
  Code2Icon,
  DownloadIcon,
  FileCode2Icon,
  MaximizeIcon,
  MinusIcon,
  PlusIcon,
  RotateCcwIcon,
  ShieldAlertIcon,
} from "lucide-react"
import {
  buildDrawioExportMessage,
  buildDrawioLoadMessage,
  handleDrawioEmbedMessage,
  MAX_VIEWER_EXPORT_BYTES,
} from "@/components/file-viewer/drawio-embed-bridge"
import { Button } from "@/components/ui/button"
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
import { toast } from "@/components/ui/toast"
import { useTheme } from "@/lib/theme"
import {
  triggerBrowserBlobDownload,
  type FileViewerSource,
} from "@/lib/file-content-source"
import { canWriteViewerFile, resolveViewerForFileAccess } from "@/lib/file-viewer-access"
import { verifyViewerBridgeMessage } from "@/lib/file-viewer-matcher"
import {
  getNormalizedFileExtension,
  type MatchedFileViewer,
} from "@/lib/file-viewer-registry"
import { isAbortError } from "@/lib/gateway-api"
import { PLUGIN_HOST_PROTOCOL } from "@/lib/plugin-host-bridge"
import { pluginsApi } from "@/lib/plugins-api"
import { cn } from "@/lib/utils"

const HARD_MAX_FILE_BYTES = 10 * 1024 * 1024
const VIEWER_INIT_TIMEOUT_MS = 10_000
const PROTOCOL_ID = "rcodex-file-viewer/v1"

export type ViewerSurfaceMode = "canvas" | "source"
export type PaperThemeMode = "paper" | "grid" | "dark"

export interface ViewerPageTab {
  id: string
  name: string
}

export interface PluginFileViewerSurfaceHandle {
  reload: () => void
  exportFile: (format: "png" | "svg") => void
  saveFile: () => Promise<boolean>
  getTextContent: () => string | null
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function decodeBase64Bytes(base64: string): Uint8Array {
  const binary = atob(base64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

function deriveExportName(fileName: string, format: "png" | "svg"): string {
  const stripped = fileName.replace(/\.(drawio\.xml|drawio\.svg|drawio)$/i, "")
  return `${stripped || "diagram"}.${format}`
}

export const PluginFileViewerSurface = React.forwardRef<
  PluginFileViewerSurfaceHandle,
  {
    source: FileViewerSource
    matchedViewer: MatchedFileViewer | null
    viewMode: ViewerSurfaceMode
    wrapLines?: boolean
    onViewModeChange?: (mode: ViewerSurfaceMode) => void
    onAfterFallbackOffline?: () => void
    onExportPendingChange?: (pending: boolean) => void
    onDirtyChange?: (dirty: boolean) => void
    onSavingChange?: (saving: boolean) => void
    className?: string
  }
>(function PluginFileViewerSurface(
  {
    source,
    matchedViewer: requestedViewer,
    viewMode,
    wrapLines = false,
    onViewModeChange,
    onAfterFallbackOffline,
    onExportPendingChange,
    onDirtyChange,
    onSavingChange,
    className,
  },
  ref
) {
  const matchedViewer = React.useMemo(
    () => resolveViewerForFileAccess(requestedViewer, source.accessMode),
    [requestedViewer, source.accessMode],
  )
  const canEditWriteback = canWriteViewerFile(source, matchedViewer)
  // 宿主使用 @/lib/theme 的 ThemeProvider（暴露 resolved: "light" | "dark"）
  const { resolved: resolvedTheme } = useTheme()
  const iframeRef = React.useRef<HTMLIFrameElement | null>(null)
  const sessionNonceRef = React.useRef<string>("")
  const pendingExportReqRef = React.useRef<string | null>(null)
  const pendingSaveResolveRef = React.useRef<((ok: boolean) => void) | null>(null)
  const draftContentRef = React.useRef<string | null>(null)
  const initTimerRef = React.useRef<number | null>(null)

  const [reloadNonce, setReloadNonce] = React.useState(0)
  const [sizeGateStatus, setSizeGateStatus] = React.useState<
    "checking" | "ready" | "confirm-soft" | "blocked-hard"
  >("checking")
  const [measuredBytes, setMeasuredBytes] = React.useState<number | null>(
    source.sizeBytes ?? null
  )
  const [overrideSoftLimit, setOverrideSoftLimit] = React.useState(false)

  const [loading, setLoading] = React.useState(true)
  const [renderPhase, setRenderPhase] = React.useState<"loading" | "rendered" | "error">("loading")
  const [errorMessage, setErrorMessage] = React.useState("")
  const [bundleHtml, setBundleHtml] = React.useState<string | null>(null)
  const [fileContent, setFileContent] = React.useState<string | null>(null)

  const [pages, setPages] = React.useState<ViewerPageTab[]>([])
  const [activePageIndex, setActivePageIndex] = React.useState(0)
  const [zoom, setZoom] = React.useState(1)
  const [paperMode, setPaperMode] = React.useState<PaperThemeMode>(() => {
    const configured = matchedViewer?.plugin.settings?.defaultPaper
    return configured === "grid" || configured === "dark" ? configured : "paper"
  })
  const [downloadingOriginal, setDownloadingOriginal] = React.useState(false)
  const [switchingOffline, setSwitchingOffline] = React.useState(false)

  const viewer = matchedViewer?.viewer ?? null
  const isOffline = !viewer || viewer.effectiveMode === "offline"

  const clearInitTimer = React.useCallback(() => {
    if (initTimerRef.current !== null) {
      window.clearTimeout(initTimerRef.current)
      initTimerRef.current = null
    }
  }, [])

  const resetStatesForTarget = React.useCallback(() => {
    clearInitTimer()
    pendingExportReqRef.current = null
    if (pendingSaveResolveRef.current) {
      pendingSaveResolveRef.current(false)
      pendingSaveResolveRef.current = null
    }
    draftContentRef.current = null
    onDirtyChange?.(false)
    onSavingChange?.(false)
    onExportPendingChange?.(false)
    setErrorMessage("")
    setBundleHtml(null)
    setPages([])
    setActivePageIndex(0)
    setZoom(1)
    setRenderPhase("loading")
    const configuredPaper = matchedViewer?.plugin.settings?.defaultPaper
    setPaperMode(
      configuredPaper === "grid" || configuredPaper === "dark" ? configuredPaper : "paper"
    )
  }, [
    clearInitTimer,
    matchedViewer?.plugin.settings?.defaultPaper,
    onDirtyChange,
    onExportPendingChange,
    onSavingChange,
  ])

  // 当切换文件或视图插件时重置软上限覆盖并清理状态
  React.useEffect(() => {
    setOverrideSoftLimit(false)
    setFileContent(null)
    setMeasuredBytes(source.sizeBytes ?? null)
    setSizeGateStatus("checking")
  }, [source.sourceKey, matchedViewer?.key, source.sizeBytes])

  // 1. 文件体积门禁 + 资源拉取
  React.useEffect(() => {
    resetStatesForTarget()
    const controller = new AbortController()
    let alive = true

    async function loadResources() {
      setLoading(true)

      if (viewMode === "canvas" && viewer?.configError) {
        setSizeGateStatus("ready")
        setLoading(false)
        setRenderPhase("error")
        setErrorMessage(viewer.configError)
        return
      }

      if (viewMode === "canvas" && viewer && !isOffline) {
        const url = viewer.embedUrl || ""
        try {
          const parsed = new URL(url)
          if (parsed.origin === window.location.origin) {
            setSizeGateStatus("ready")
            setLoading(false)
            setRenderPhase("error")
            setErrorMessage("安全策略拦截：外部引擎地址禁止指向 Console 同源域名")
            return
          }
        } catch {
          setSizeGateStatus("ready")
          setLoading(false)
          setRenderPhase("error")
          setErrorMessage("外部引擎地址格式无效")
          return
        }
      }

      // 预检文件大小
      let knownBytes = source.sizeBytes ?? null
      if (knownBytes === null && source.statSize) {
        knownBytes = await source.statSize(controller.signal)
        if (!alive || controller.signal.aborted) return
        setMeasuredBytes(knownBytes)
      }

      const hardCap = HARD_MAX_FILE_BYTES
      const softCap = viewer?.maxFileSizeBytes ?? 5 * 1024 * 1024

      if (knownBytes !== null && knownBytes > hardCap) {
        setSizeGateStatus("blocked-hard")
        setLoading(false)
        return
      }
      if (
        viewMode === "canvas" &&
        viewer &&
        knownBytes !== null &&
        knownBytes > softCap &&
        !overrideSoftLimit
      ) {
        setSizeGateStatus("confirm-soft")
        setLoading(false)
        return
      }

      setSizeGateStatus("ready")

      try {
        const format = viewMode === "source" || !viewer ? "text" : viewer.contentFormat
        const needBundle = viewMode === "canvas" && viewer && isOffline

        const [contentText, loadedBundle] = await Promise.all([
          fileContent !== null && viewMode === "source"
            ? Promise.resolve(fileContent)
            : source.readContent(format, controller.signal),
          needBundle && matchedViewer
            ? pluginsApi.getViewerBundleHtml(
                matchedViewer.pluginId,
                matchedViewer.viewer.id,
                controller.signal
              )
            : Promise.resolve(null),
        ])

        if (!alive || controller.signal.aborted) return
        // readContent 后按实际 UTF-8 字节数复核 10 MB 硬上限与软上限，避免缺失或陈旧 sizeBytes 绕过门禁
        const actualBytes = new TextEncoder().encode(contentText).byteLength
        setMeasuredBytes(actualBytes)
        if (actualBytes > hardCap) {
          setFileContent(null)
          setBundleHtml(null)
          setSizeGateStatus("blocked-hard")
          setLoading(false)
          return
        }
        if (
          viewMode === "canvas" &&
          viewer &&
          knownBytes === null &&
          actualBytes > softCap &&
          !overrideSoftLimit
        ) {
          setFileContent(null)
          setBundleHtml(null)
          setSizeGateStatus("confirm-soft")
          setLoading(false)
          return
        }
        setFileContent(contentText)
        if (loadedBundle !== null) {
          setBundleHtml(loadedBundle)
        }
        setLoading(false)

        if (viewMode === "canvas" && viewer) {
          sessionNonceRef.current =
            typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
              ? crypto.randomUUID()
              : `${Date.now()}-${Math.random().toString(16).slice(2)}`
          setRenderPhase("loading")
          clearInitTimer()
          initTimerRef.current = window.setTimeout(() => {
            setRenderPhase("error")
            setErrorMessage(
              isOffline
                ? "离线渲染引擎初始化超时（10s），请重试或查看源码"
                : "外部引擎加载超时（10s），可能网络不可达或被浏览器拦截"
            )
          }, VIEWER_INIT_TIMEOUT_MS)
        } else {
          setRenderPhase("rendered")
        }
      } catch (err) {
        if (!alive || controller.signal.aborted || isAbortError(err)) return
        setLoading(false)
        setRenderPhase("error")
        setErrorMessage(err instanceof Error ? err.message : "加载文件或插件资源失败")
      }
    }

    void loadResources()

    return () => {
      alive = false
      controller.abort()
      clearInitTimer()
      pendingSaveResolveRef.current?.(false)
      pendingSaveResolveRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    source.sourceKey,
    matchedViewer?.key,
    matchedViewer?.viewer.effectiveMode,
    matchedViewer?.viewer.embedUrl,
    viewMode,
    overrideSoftLimit,
    reloadNonce,
  ])

  const postToViewer = React.useCallback(
    (type: string, payload?: Record<string, unknown>) => {
      const target = iframeRef.current?.contentWindow
      if (!target || !viewer || !sessionNonceRef.current) return
      const targetOrigin = isOffline ? "*" : viewer.effectiveOrigin
      if (!targetOrigin) return
      if (isOffline || viewer.embedProtocol === "rcodex-v1") {
        target.postMessage(
          {
            protocol: PROTOCOL_ID,
            nonce: sessionNonceRef.current,
            type,
            payload,
          },
          targetOrigin
        )
      }
    },
    [isOffline, viewer]
  )

  const handleExportCompleted = React.useCallback(
    (result: {
      format: "png" | "svg"
      mimeType: string
      dataBase64?: string
      svgText?: string
    }) => {
      pendingExportReqRef.current = null
      onExportPendingChange?.(false)
      try {
        let blob: Blob
        if (result.format === "svg" && typeof result.svgText === "string") {
          if (result.svgText.length > MAX_VIEWER_EXPORT_BYTES) {
            throw new Error("导出的 SVG 超过 25 MB 安全上限")
          }
          blob = new Blob([result.svgText], { type: "image/svg+xml;charset=utf-8" })
        } else if (typeof result.dataBase64 === "string" && result.dataBase64) {
          const bytes = decodeBase64Bytes(result.dataBase64)
          if (bytes.byteLength > MAX_VIEWER_EXPORT_BYTES) {
            throw new Error("导出的 PNG 超过 25 MB 安全上限")
          }
          const copy = new Uint8Array(bytes.byteLength)
          copy.set(bytes)
          blob = new Blob([copy], { type: result.mimeType || "image/png" })
        } else {
          throw new Error("导出结果为空")
        }
        triggerBrowserBlobDownload(blob, deriveExportName(source.fileName, result.format))
        toast.add({
          title: `已导出 ${result.format.toUpperCase()}`,
          type: "success",
        })
      } catch (err) {
        toast.add({
          title: "导出失败",
          description: err instanceof Error ? err.message : "请重试",
          type: "error",
        })
      }
    },
    [onExportPendingChange, source.fileName]
  )

  const saveDraft = React.useCallback(async (content: string): Promise<boolean> => {
    if (!canEditWriteback || !matchedViewer) return false
    onSavingChange?.(true)
    try {
      await pluginsApi.rpc(matchedViewer.pluginId, "workspace.writeFile", {
        relPath: source.displayPath || source.fileName,
        content,
        encoding: matchedViewer.viewer.contentFormat === "base64" ? "base64" : "utf8",
      })
      setFileContent(content)
      if (draftContentRef.current === content) {
        draftContentRef.current = null
        onDirtyChange?.(false)
      }
      toast.add({ title: `已保存「${source.fileName}」`, type: "success" })
      return true
    } catch (err) {
      toast.add({
        title: "保存文件失败",
        description: err instanceof Error ? err.message : "请检查写入权限或文件冲突",
        type: "error",
      })
      return false
    } finally {
      onSavingChange?.(false)
    }
  }, [canEditWriteback, matchedViewer, onDirtyChange, onSavingChange, source.displayPath, source.fileName])

  // 2. 监听 iframe postMessage 握手与状态回报
  React.useEffect(() => {
    if (viewMode !== "canvas" || !viewer || sizeGateStatus !== "ready") return

    const onMessage = (event: MessageEvent) => {
      const expectedWin = iframeRef.current?.contentWindow ?? null
      if (!expectedWin || event.source !== expectedWin) return

      // 支持 V2 fileViewers 通过 Host Bridge RPC 执行受控写回
      if (
        event.data &&
        typeof event.data === "object" &&
        (event.data as Record<string, unknown>).protocol === PLUGIN_HOST_PROTOCOL
      ) {
        const frame = event.data as Record<string, unknown>
        if (
          frame.type === "bridge:req" &&
          frame.method === "workspace.writeFile" &&
          matchedViewer
        ) {
          const reqId = typeof frame.reqId === "string" ? frame.reqId : ""
          const nonce = typeof frame.sessionNonce === "string" ? frame.sessionNonce : ""
          if (!canEditWriteback) {
            expectedWin.postMessage({
              protocol: PLUGIN_HOST_PROTOCOL,
              sessionNonce: nonce,
              type: "bridge:res",
              reqId,
              ok: false,
              error: { code: "PERMISSION_DENIED", message: "当前文件不可保存" },
            }, "*")
            return
          }
          const params =
            frame.params && typeof frame.params === "object"
              ? (frame.params as Record<string, unknown>)
              : {}
          onSavingChange?.(true)
          void pluginsApi
            .rpc(matchedViewer.pluginId, "workspace.writeFile", params)
            .then((data) => {
              if (typeof params.content === "string") {
                setFileContent(params.content)
              }
              draftContentRef.current = null
              onDirtyChange?.(false)
              toast.add({ title: `已保存「${source.fileName}」`, type: "success" })
              expectedWin.postMessage(
                {
                  protocol: PLUGIN_HOST_PROTOCOL,
                  sessionNonce: nonce,
                  type: "bridge:res",
                  reqId,
                  ok: true,
                  data,
                },
                "*"
              )
            })
            .catch((err) => {
              const msg = err instanceof Error ? err.message : "保存文件失败"
              toast.add({ title: "保存文件失败", description: msg, type: "error" })
              expectedWin.postMessage(
                {
                  protocol: PLUGIN_HOST_PROTOCOL,
                  sessionNonce: nonce,
                  type: "bridge:res",
                  reqId,
                  ok: false,
                  error: { code: "INTERNAL_ERROR", message: msg },
                },
                "*"
              )
            })
            .finally(() => {
              onSavingChange?.(false)
            })
        }
        return
      }

      if (!isOffline && viewer.embedProtocol === "drawio-embed-json") {
        const externalOrigin = viewer.effectiveOrigin
        if (!externalOrigin || event.origin !== externalOrigin) return
        handleDrawioEmbedMessage(event.data, {
          onInit: () => {
            if (fileContent === null) return
            expectedWin.postMessage(
              buildDrawioLoadMessage(fileContent, source.fileName, canEditWriteback),
              externalOrigin
            )
          },
          onLoaded: () => {
            clearInitTimer()
            setRenderPhase("rendered")
          },
          onDraftChanged: (xml) => {
            if (!canEditWriteback || xml.length > 5 * 1024 * 1024) return
            draftContentRef.current = xml
            onDirtyChange?.(xml !== fileContent)
          },
          onExported: handleExportCompleted,
          onError: (msg) => {
            clearInitTimer()
            pendingExportReqRef.current = null
            onExportPendingChange?.(false)
            setRenderPhase("error")
            setErrorMessage(msg)
          },
        })
        return
      }

      const verified = verifyViewerBridgeMessage({
        source: event.source,
        expectedWindow: expectedWin,
        origin: event.origin,
        mode: viewer.effectiveMode,
        expectedOrigin: viewer.effectiveOrigin,
        data: event.data,
        expectedProtocol: PROTOCOL_ID,
        sessionNonce: sessionNonceRef.current,
      })
      if (!verified.valid || !verified.type) return

      if (verified.type === "viewer:boot") {
        const targetOrigin = isOffline ? "*" : viewer.effectiveOrigin
        if (!targetOrigin || !sessionNonceRef.current || fileContent === null) return
        expectedWin.postMessage(
          {
            protocol: PROTOCOL_ID,
            nonce: sessionNonceRef.current,
            type: "host:load",
            payload: {
              fileName: source.fileName,
              extension: getNormalizedFileExtension(source.fileName),
              content: fileContent,
              contentFormat: viewer.contentFormat,
              readonly: source.accessMode === "referenced-readonly",
              theme: resolvedTheme,
              paperMode,
              settings: matchedViewer?.plugin.settings ?? {},
            },
          },
          targetOrigin
        )
      } else if (verified.type === "viewer:rendered") {
        clearInitTimer()
        setRenderPhase("rendered")
        const rawPages = Array.isArray(verified.payload?.pages)
          ? verified.payload.pages
          : []
        const normalizedPages: ViewerPageTab[] = rawPages
          .map((item, idx) => {
            if (!item || typeof item !== "object") return null
            const rec = item as Record<string, unknown>
            return {
              id: typeof rec.id === "string" ? rec.id : `page-${idx}`,
              name: typeof rec.name === "string" ? rec.name : `第 ${idx + 1} 页`,
            }
          })
          .filter((item): item is ViewerPageTab => item !== null)
        setPages(normalizedPages)
        if (typeof verified.payload?.activePageIndex === "number") {
          setActivePageIndex(verified.payload.activePageIndex)
        }
        if (typeof verified.payload?.zoom === "number") {
          setZoom(verified.payload.zoom)
        }
      } else if (verified.type === "viewer:state") {
        if (typeof verified.payload?.activePageIndex === "number") {
          setActivePageIndex(verified.payload.activePageIndex)
        }
        if (typeof verified.payload?.zoom === "number") {
          setZoom(verified.payload.zoom)
        }
      } else if (verified.type === "viewer:export-result") {
        const reqId =
          typeof verified.payload?.requestId === "string" ? verified.payload.requestId : ""
        if (!pendingExportReqRef.current || reqId !== pendingExportReqRef.current) return
        const fmt = verified.payload?.format === "svg" ? "svg" : "png"
        handleExportCompleted({
          format: fmt,
          mimeType:
            typeof verified.payload?.mimeType === "string"
              ? verified.payload.mimeType
              : fmt === "svg"
                ? "image/svg+xml"
                : "image/png",
          dataBase64:
            typeof verified.payload?.dataBase64 === "string"
              ? verified.payload.dataBase64
              : undefined,
          svgText:
            typeof verified.payload?.svgText === "string"
              ? verified.payload.svgText
              : undefined,
        })
      } else if (verified.type === "viewer:dirty") {
        if (!canEditWriteback) return
        const isDirty = Boolean(verified.payload?.dirty)
        if (typeof verified.payload?.content === "string") {
          draftContentRef.current = verified.payload.content
        }
        onDirtyChange?.(isDirty)
      } else if (verified.type === "viewer:save") {
        if (!canEditWriteback) return
        const contentToSave =
          typeof verified.payload?.content === "string"
            ? verified.payload.content
            : draftContentRef.current
        const resolveSave = pendingSaveResolveRef.current
        pendingSaveResolveRef.current = null
        if (typeof contentToSave !== "string") return resolveSave?.(false)
        draftContentRef.current = contentToSave
        void saveDraft(contentToSave).then((ok) => resolveSave?.(ok))
      } else if (verified.type === "viewer:error") {
        const reqId =
          typeof verified.payload?.requestId === "string" ? verified.payload.requestId : ""
        const msg =
          typeof verified.payload?.message === "string"
            ? verified.payload.message
            : "预览渲染失败"
        if (reqId && reqId === pendingExportReqRef.current) {
          pendingExportReqRef.current = null
          onExportPendingChange?.(false)
          toast.add({ title: "导出失败", description: msg, type: "error" })
          return
        }
        clearInitTimer()
        setRenderPhase("error")
        setErrorMessage(msg)
      }
    }

    window.addEventListener("message", onMessage)
    return () => {
      window.removeEventListener("message", onMessage)
    }
  }, [
    canEditWriteback,
    clearInitTimer,
    fileContent,
    handleExportCompleted,
    isOffline,
    matchedViewer,
    onDirtyChange,
    onExportPendingChange,
    onSavingChange,
    paperMode,
    resolvedTheme,
    saveDraft,
    sizeGateStatus,
    source.accessMode,
    source.displayPath,
    source.fileName,
    viewMode,
    viewer,
  ])

  // 同步宿主主题变化到离线沙箱
  React.useEffect(() => {
    if (viewMode === "canvas" && renderPhase === "rendered" && isOffline) {
      postToViewer("host:set-theme", { theme: resolvedTheme })
    }
  }, [isOffline, postToViewer, renderPhase, resolvedTheme, viewMode])

  React.useImperativeHandle(
    ref,
    () => ({
      reload: () => {
        setReloadNonce((n) => n + 1)
      },
      exportFile: (format) => {
        if (viewMode !== "canvas" || renderPhase !== "rendered" || !viewer) return
        const target = iframeRef.current?.contentWindow
        if (!target) return
        const targetOrigin = isOffline ? "*" : viewer.effectiveOrigin
        if (!targetOrigin) return
        const requestId = `exp-${Date.now()}-${Math.random().toString(16).slice(2)}`
        pendingExportReqRef.current = requestId
        onExportPendingChange?.(true)
        if (!isOffline && viewer.embedProtocol === "drawio-embed-json") {
          target.postMessage(buildDrawioExportMessage(format), targetOrigin)
        } else {
          postToViewer("host:export", {
            requestId,
            format,
            scale: format === "png" ? 2 : 1,
          })
        }
      },
      saveFile: async () => {
        if (!canEditWriteback || viewMode !== "canvas") return false
        if (!isOffline && viewer?.embedProtocol === "drawio-embed-json") {
          return draftContentRef.current !== null && saveDraft(draftContentRef.current)
        }
        if (draftContentRef.current !== null && iframeRef.current?.contentWindow) {
          // 请求沙箱返回最新内容并执行回写，若未响应则兜底直存缓存草稿
          return await new Promise<boolean>((resolve) => {
            pendingSaveResolveRef.current = resolve
            postToViewer("host:request-save")
            window.setTimeout(() => {
              if (pendingSaveResolveRef.current !== resolve) return
              pendingSaveResolveRef.current = null
              const fallback = draftContentRef.current
              if (fallback === null) resolve(false)
              else void saveDraft(fallback).then(resolve)
            }, 800)
          })
        }
        postToViewer("host:request-save")
        return true
      },
      getTextContent: () => fileContent,
    }),
    [
      canEditWriteback,
      fileContent,
      isOffline,
      onExportPendingChange,
      postToViewer,
      renderPhase,
      saveDraft,
      viewMode,
      viewer,
    ]
  )

  async function handleDownloadOriginal() {
    if (downloadingOriginal) return
    setDownloadingOriginal(true)
    try {
      await source.downloadOriginal()
    } catch (err) {
      toast.add({
        title: "下载失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setDownloadingOriginal(false)
    }
  }

  async function handleFallbackToOffline() {
    if (!matchedViewer || switchingOffline) return
    setSwitchingOffline(true)
    try {
      await pluginsApi.updateSettings(matchedViewer.pluginId, { engineMode: "offline" })
      toast.add({ title: "已切换至离线内置引擎", type: "success" })
      onAfterFallbackOffline?.()
      setReloadNonce((n) => n + 1)
    } catch (err) {
      toast.add({
        title: "切换离线引擎失败",
        description: err instanceof Error ? err.message : "请前往插件设置手动调整",
        type: "error",
      })
    } finally {
      setSwitchingOffline(false)
    }
  }

  function handleChangePaper(nextPaper: PaperThemeMode) {
    setPaperMode(nextPaper)
    postToViewer("host:set-paper", { paperMode: nextPaper })
  }

  if (sizeGateStatus === "blocked-hard") {
    return (
      <div className={cn("flex min-h-0 flex-1 items-center justify-center p-6", className)}>
        <Empty className="max-w-md border-0">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ShieldAlertIcon />
            </EmptyMedia>
            <EmptyTitle className="text-sm">文件体积过大，已禁止注入预览沙箱</EmptyTitle>
            <EmptyDescription className="text-xs">
              {measuredBytes
                ? `「${source.fileName}」体积为 ${formatMb(measuredBytes)}，超过 10.0 MB 安全上限，请下载后在本地打开。`
                : `「${source.fileName}」体积超过 10.0 MB 安全上限，请下载后在本地打开。`}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button
              type="button"
              size="sm"
              disabled={downloadingOriginal}
              onClick={() => void handleDownloadOriginal()}
            >
              {downloadingOriginal ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <DownloadIcon data-icon="inline-start" />
              )}
              下载原文件
            </Button>
          </EmptyContent>
        </Empty>
      </div>
    )
  }

  if (sizeGateStatus === "confirm-soft") {
    return (
      <div className={cn("flex min-h-0 flex-1 items-center justify-center p-6", className)}>
        <Empty className="max-w-md border-0">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <AlertTriangleIcon />
            </EmptyMedia>
            <EmptyTitle className="text-sm">大文件渲染确认</EmptyTitle>
            <EmptyDescription className="text-xs">
              {`「${source.fileName}」体积为 ${measuredBytes ? formatMb(measuredBytes) : "较大文件"}（建议上限 ${formatMb(viewer?.maxFileSizeBytes ?? 5 * 1024 * 1024)}），直接渲染可能耗时较长。`}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="flex flex-wrap items-center justify-center gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => setOverrideSoftLimit(true)}
            >
              仍要尝试渲染
            </Button>
            {onViewModeChange && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onViewModeChange("source")}
              >
                <Code2Icon data-icon="inline-start" />
                查看源码
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={downloadingOriginal}
              onClick={() => void handleDownloadOriginal()}
            >
              <DownloadIcon data-icon="inline-start" />
              下载原文件
            </Button>
          </EmptyContent>
        </Empty>
      </div>
    )
  }

  if (viewMode === "source") {
    if (loading) {
      return (
        <div className={cn("flex min-h-0 flex-1 flex-col gap-3 bg-muted/20 p-5", className)}>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Spinner className="size-3.5" />
            <span>正在加载文件源码…</span>
          </div>
          <Skeleton className="min-h-0 flex-1 rounded-xl" />
        </div>
      )
    }
    if (renderPhase === "error" || fileContent === null) {
      return (
        <div className={cn("flex min-h-0 flex-1 items-center justify-center p-6", className)}>
          <Empty className="max-w-md border-0">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileCode2Icon />
              </EmptyMedia>
              <EmptyTitle className="text-sm">无法读取源码</EmptyTitle>
              <EmptyDescription className="text-xs">
                {errorMessage || "文件可能为二进制格式或暂不可读，请尝试下载原文件。"}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button
                type="button"
                size="sm"
                disabled={downloadingOriginal}
                onClick={() => void handleDownloadOriginal()}
              >
                <DownloadIcon data-icon="inline-start" />
                下载原文件
              </Button>
            </EmptyContent>
          </Empty>
        </div>
      )
    }
    return (
      <div className={cn("min-h-0 flex-1 overflow-auto bg-background", className)}>
        <pre
          className={cn(
            "p-4 font-mono text-xs leading-relaxed text-foreground",
            wrapLines ? "whitespace-pre-wrap break-words" : "whitespace-pre"
          )}
        >
          {fileContent}
        </pre>
      </div>
    )
  }

  if (!viewer) {
    return (
      <div className={cn("flex min-h-0 flex-1 items-center justify-center p-6", className)}>
        <Empty className="max-w-md border-0">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileCode2Icon />
            </EmptyMedia>
            <EmptyTitle className="text-sm">未找到可用预览插件</EmptyTitle>
            <EmptyDescription className="text-xs">
              请切换源码视图或下载原文件查看。
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    )
  }

  if (renderPhase === "error") {
    return (
      <div className={cn("flex min-h-0 flex-1 items-center justify-center p-6", className)}>
        <Empty className="max-w-md border-0">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <AlertTriangleIcon />
            </EmptyMedia>
            <EmptyTitle className="text-sm">无法预览「{source.fileName}」</EmptyTitle>
            <EmptyDescription className="text-xs">
              {errorMessage || "渲染引擎返回错误或超时。"}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="flex flex-wrap items-center justify-center gap-2">
            {!isOffline && (
              <Button
                type="button"
                size="sm"
                disabled={switchingOffline}
                onClick={() => void handleFallbackToOffline()}
              >
                {switchingOffline ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <RotateCcwIcon data-icon="inline-start" />
                )}
                切换至离线内置引擎
              </Button>
            )}
            {onViewModeChange && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onViewModeChange("source")}
              >
                <Code2Icon data-icon="inline-start" />
                查看源码
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={downloadingOriginal}
              onClick={() => void handleDownloadOriginal()}
            >
              <DownloadIcon data-icon="inline-start" />
              下载原文件
            </Button>
          </EmptyContent>
        </Empty>
      </div>
    )
  }

  return (
    <div className={cn("relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background", className)}>
      {(loading || renderPhase === "loading") && (
        <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 bg-background/90">
          <Spinner className="size-5 text-primary" />
          <span className="text-xs text-muted-foreground">
            {isOffline
              ? `正在加载 ${viewer.title} 离线沙箱…`
              : `正在连接 ${viewer.effectiveOrigin || "外部渲染引擎"}…`}
          </span>
        </div>
      )}

      {isOffline &&
        bundleHtml !== null &&
        sizeGateStatus === "ready" &&
        !loading &&
        fileContent !== null && (
        <iframe
          key={`${source.sourceKey}:${viewer.id}:offline:${reloadNonce}`}
          ref={iframeRef}
          title={source.fileName || viewer.title}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          srcDoc={bundleHtml}
          className="h-full w-full border-0 bg-transparent"
        />
      )}

      {!isOffline &&
        viewer.embedUrl &&
        sizeGateStatus === "ready" &&
        !loading &&
        fileContent !== null && (
        <iframe
          key={`${source.sourceKey}:${viewer.id}:${viewer.embedUrl}:${reloadNonce}`}
          ref={iframeRef}
          title={source.fileName || viewer.title}
          sandbox="allow-scripts allow-same-origin"
          referrerPolicy="no-referrer"
          src={viewer.embedUrl}
          className="h-full w-full border-0 bg-white"
        />
      )}

      {/* 左下角：多页签切换器 */}
      {renderPhase === "rendered" && isOffline && pages.length >= 2 && (
        <div className="absolute bottom-3 left-3 z-20 flex max-w-[60%] items-center gap-1 overflow-x-auto rounded-full border border-border/70 bg-popover/96 p-1 shadow-md">
          {pages.map((pg, idx) => (
            <button
              key={pg.id}
              type="button"
              onClick={() => {
                setActivePageIndex(idx)
                postToViewer("host:select-page", { pageIndex: idx })
              }}
              className={cn(
                "shrink-0 rounded-full px-2.5 py-1 text-xs transition-colors",
                idx === activePageIndex
                  ? "bg-primary text-primary-foreground font-medium"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              )}
            >
              {pg.name}
            </button>
          ))}
        </div>
      )}

      {/* 右下角：缩放与纸面底色胶囊 */}
      {renderPhase === "rendered" && isOffline && (
        <div className="absolute right-3 bottom-3 z-20 flex flex-wrap items-center gap-1.5">
          {viewer.capabilities.paperThemes && (
            <div className="flex items-center gap-0.5 rounded-full border border-border/70 bg-popover/96 p-1 shadow-md">
              {(
                [
                  { id: "paper", label: "净白图纸" },
                  { id: "grid", label: "工程网格" },
                  { id: "dark", label: "暗色反相" },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleChangePaper(item.id)}
                  className={cn(
                    "rounded-full px-2 py-1 text-[11px] transition-colors",
                    paperMode === item.id
                      ? "bg-accent font-medium text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center gap-0.5 rounded-full border border-border/70 bg-popover/96 p-1 shadow-md">
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label="缩小"
              onClick={() => postToViewer("host:zoom", { action: "out" })}
            >
              <MinusIcon className="size-3.5" />
            </Button>
            <button
              type="button"
              onClick={() => postToViewer("host:zoom", { action: "reset" })}
              className="min-w-11 px-1.5 text-center font-mono text-[11px] tabular-nums text-foreground hover:text-primary"
              title="点击重置为 100%"
            >
              {`${Math.round(zoom * 100)}%`}
            </button>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label="放大"
              onClick={() => postToViewer("host:zoom", { action: "in" })}
            >
              <PlusIcon className="size-3.5" />
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => postToViewer("host:zoom", { action: "fit" })}
              className="h-6 px-2 text-[11px]"
              title="适应画布"
            >
              <MaximizeIcon className="size-3" />
              <span>适应</span>
            </Button>
          </div>
        </div>
      )}
    </div>
  )
})
