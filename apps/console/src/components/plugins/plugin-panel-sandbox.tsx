import {collectTelemetryTargets,telemetryJumpEvent} from "@/lib/telemetry-navigation"
import * as React from "react"
import {
  AlertTriangleIcon,
  PowerOffIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  ShieldAlertIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { toast } from "@/components/ui/toast"
import { useI18n } from "@/lib/i18n"
import {
  createPluginHostBridge,
  DEFAULT_BRIDGE_HANDSHAKE_TIMEOUT_MS,
  type BridgeUiHandlers,
  type PluginHostBridgeController,
} from "@/lib/plugin-host-bridge"
import {
  collectConsoleThemeTokens,
  injectHostThemeIntoBundleHtml,
} from "@/lib/plugin-theme-tokens"
import {
  mapHttpErrorToBridgeCode,
  pluginsApi,
  type PluginPanelDef,
  type PluginView,
} from "@/lib/plugins-api"
import {
  hasPluginGrantedCapability,
  resolvePluginGrantedCapabilities,
  serializeCapabilitiesSignature,
  usePluginHost,
} from "@/lib/plugin-slot-registry"
import { useTheme } from "@/lib/theme"
import { cn } from "@/lib/utils"

interface SandboxErrorBoundaryState {
  hasError: boolean
  message: string
}

class PluginSandboxErrorBoundary extends React.Component<
  { onReset: () => void; children: React.ReactNode },
  SandboxErrorBoundaryState
> {
  state: SandboxErrorBoundaryState = { hasError: false, message: "" }

  static getDerivedStateFromError(error: Error): SandboxErrorBoundaryState {
    return { hasError: true, message: error.message || "面板渲染发生异常" }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
          <AlertTriangleIcon className="size-8 text-destructive" />
          <div className="text-sm font-medium text-foreground">插件面板渲染异常</div>
          <p className="max-w-xs text-xs text-muted-foreground">{this.state.message}</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              this.setState({ hasError: false, message: "" })
              this.props.onReset()
            }}
          >
            <RefreshCwIcon data-icon="inline-start" />
            重新加载
          </Button>
        </div>
      )
    }
    return this.props.children
  }
}

export interface PluginPanelSandboxProps {
  plugin: PluginView
  panel: PluginPanelDef
  initialPayload?: unknown
  activeWorkspaceId?: string
  reloadSignal?: number
  onOpenFile?: (relPath: string, opts?: { viewerId?: string }) => void | Promise<void>
  onOpenPanel?: (panelId: string, payload?: unknown) => void | Promise<void>
  onRunCommand?: (commandId: string, args?: unknown) => void | Promise<void>
  onConfirmRequest: (input: {
    pluginName: string
    title: string
    description?: string
    confirmText?: string
  }) => Promise<boolean>
  onOpenAudit: (plugin: PluginView) => void
  onOpenLogs: (plugin: PluginView) => void
  onRequestRollback: (plugin: PluginView) => void
  onDisabled?: () => void
  className?: string
}

type SandboxPhase = "loading" | "ready" | "timeout" | "error"

/** 受控沙箱面板容器：iframe + rcodex-host-bridge/v1 握手 + 8s 超时 + 崩溃隔离恢复栏。 */
export function PluginPanelSandbox(props: PluginPanelSandboxProps) {
  const {
    plugin,
    panel,
    initialPayload,
    activeWorkspaceId,
    reloadSignal = 0,
    onOpenFile,
    onOpenPanel,
    onRunCommand,
    onConfirmRequest,
    onOpenAudit,
    onOpenLogs,
    onRequestRollback,
    onDisabled,
    className,
  } = props

  const { resolved: theme, accent, customAccent } = useTheme()
  const { locale } = useI18n()
  const host = usePluginHost()
  const registerTelemetryListener = host?.registerTelemetryListener

  const iframeRef = React.useRef<HTMLIFrameElement | null>(null)
  const bridgeRef = React.useRef<PluginHostBridgeController | null>(null)
  const [phase, setPhase] = React.useState<SandboxPhase>("loading")
  const [themedBundleHtml, setBundleHtml] = React.useState<string>("")
  const [errorMessage, setErrorMessage] = React.useState("")
  const [deniedCapabilityHint, setDeniedCapabilityHint] = React.useState(false)
  const [localReloadNonce, setLocalReloadNonce] = React.useState(0)
  const [disabling, setDisabling] = React.useState(false)

  const resolvedDeclaredCapabilities =
    plugin.capabilities?.declaredCapabilities ?? plugin.declaredCapabilities
  const capabilitySignature = React.useMemo(
    () => serializeCapabilitiesSignature(plugin.approvedCapabilities, resolvedDeclaredCapabilities),
    [plugin.approvedCapabilities, resolvedDeclaredCapabilities]
  )

  const themeRef = React.useRef(theme)
  const themeTokensRef = React.useRef<Record<string, string>>({})
  const localeRef = React.useRef(locale)
  const payloadRef = React.useRef(initialPayload)
  const activeWorkspaceIdRef = React.useRef(activeWorkspaceId)
  const grantedCapabilitiesRef = React.useRef<string[]>(resolvePluginGrantedCapabilities(plugin))
  const callbacksRef = React.useRef({
    onOpenFile,
    onOpenPanel,
    onRunCommand,
    onConfirmRequest,
    onOpenLogs,
  })

  const telemetryAllowed = hasPluginGrantedCapability(plugin, "telemetry:read")

  React.useEffect(() => {
    themeRef.current = theme
    localeRef.current = locale
    payloadRef.current = initialPayload
    activeWorkspaceIdRef.current = activeWorkspaceId
    grantedCapabilitiesRef.current = resolvePluginGrantedCapabilities(plugin)
    callbacksRef.current = {
      onOpenFile,
      onOpenPanel,
      onRunCommand,
      onConfirmRequest,
      onOpenLogs,
    }
  }, [
    theme,
    locale,
    initialPayload,
    activeWorkspaceId,
    plugin,
    onOpenFile,
    onOpenPanel,
    onRunCommand,
    onConfirmRequest,
    onOpenLogs,
  ])

  React.useEffect(() => {
    let alive = true
    const controller = new AbortController()
    bridgeRef.current?.destroy()
    bridgeRef.current = null

    setPhase("loading")
    setErrorMessage("")
    setDeniedCapabilityHint(false)
    setBundleHtml("")

    const loadAndConnect = async () => {
      try {
        const html = await pluginsApi.getPanelBundleHtml(
          plugin.id,
          panel.id,
          controller.signal
        )
        if (!alive || controller.signal.aborted) return

        const inspector = plugin.id === "rcodex.llm-telemetry-inspector"
        let targets = collectTelemetryTargets(null)
        const uiHandlers: BridgeUiHandlers = {
          getContext: () => ({
            theme: themeRef.current,
            themeTokens:
              Object.keys(themeTokensRef.current).length > 0
                ? themeTokensRef.current
                : collectConsoleThemeTokens(themeRef.current),
            locale: localeRef.current,
            initialPayload: payloadRef.current,
          }),
          notify: ({ level, message }) => {
            toast.add({ title: message, type: level })
          },
          confirm: (input) =>
            callbacksRef.current.onConfirmRequest({
              pluginName: plugin.name || plugin.id,
              title: input.title,
              description: input.description,
              confirmText: input.confirmText,
            }),
          copyText: async (text) => {
            if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
              try {
                await navigator.clipboard.writeText(text)
                return
              } catch {
                // 局域网非 HTTPS 环境下退回隐藏 textarea 复制
              }
            }
            const ta = document.createElement("textarea")
            ta.value = text
            ta.setAttribute("readonly", "")
            ta.style.position = "fixed"
            ta.style.left = "-9999px"
            ta.style.opacity = "0"
            document.body.appendChild(ta)
            ta.select()
            const ok = document.execCommand("copy")
            document.body.removeChild(ta)
            if (!ok) {
              throw new Error("剪贴板写入失败，请手动复制")
            }
          },
          downloadFile: ({ filename, content, mimeType }) => {
            const blob = new Blob([content], { type: `${mimeType};charset=utf-8` })
            const url = URL.createObjectURL(blob)
            const a = document.createElement("a")
            a.href = url
            a.download = filename
            a.rel = "noopener"
            a.style.display = "none"
            document.body.appendChild(a)
            a.click()
            document.body.removeChild(a)
            window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
          },
          openFile: async (relPath, opts) => {
            await callbacksRef.current.onOpenFile?.(relPath, opts)
          },
          openPanel: async (panelId, payload) => {
            await callbacksRef.current.onOpenPanel?.(panelId, payload)
          },
          runCommand: async (commandId, args) => {
            if (inspector && commandId === "telemetry.openRequest") {
              const target = typeof args === "string" && targets.get(args)
              if (!alive || !target || !telemetryAllowed) throw new Error("Target unavailable")
              window.dispatchEvent(new CustomEvent(telemetryJumpEvent,{detail:target}))
              return
            }
            await callbacksRef.current.onRunCommand?.(commandId, args)
          },
        }

        // 在 passive effect 阶段实时采样已落盘到 documentElement 的最新主题 Token
        const freshTokens = collectConsoleThemeTokens(themeRef.current)
        themeTokensRef.current = freshTokens

        const bridge = createPluginHostBridge({
          context: {
            pluginId: plugin.id,
            slotId: panel.id,
            theme: themeRef.current,
            themeTokens: freshTokens,
            locale: localeRef.current,
            grantedCapabilities: grantedCapabilitiesRef.current,
            activeWorkspaceId: activeWorkspaceIdRef.current,
            initialPayload: payloadRef.current,
          },
          getContentWindow: () => iframeRef.current?.contentWindow ?? null,
          uiHandlers,
          invokeRpc: async (method, params, signal) => {
            const result = await pluginsApi.rpc(plugin.id, method, params, signal)
            if (inspector && method === "telemetry.getRecentRequests") targets = collectTelemetryTargets(result)
            return result
          },
          mapRpcError: mapHttpErrorToBridgeCode,
          handshakeTimeoutMs: DEFAULT_BRIDGE_HANDSHAKE_TIMEOUT_MS,
          onReady: () => {
            if (!alive) return
            setPhase("ready")
          },
          onHandshakeTimeout: () => {
            if (!alive) return
            setPhase("timeout")
          },
          onPermissionDenied: () => {
            if (!alive) return
            setDeniedCapabilityHint(true)
          },
        })

        bridgeRef.current = bridge
        // 只在加载时注入主题，后续变更通过事件推送，避免重载 iframe。
        setBundleHtml(html ? injectHostThemeIntoBundleHtml(html, themeRef.current, themeTokensRef.current) : "")
      } catch (err) {
        if (!alive || controller.signal.aborted) return
        setPhase("error")
        setErrorMessage(err instanceof Error ? err.message : "加载插件面板资源失败")
      }
    }

    void loadAndConnect()

    return () => {
      alive = false
      controller.abort()
      bridgeRef.current?.destroy()
      bridgeRef.current = null
    }
  }, [
    plugin.id,
    plugin.name,
    plugin.version,
    telemetryAllowed,
    capabilitySignature,
    panel.id,
    reloadSignal,
    localReloadNonce,
  ])

  // 主题变化实时推送到沙箱：必须在 useEffect（ThemeProvider 的 useLayoutEffect 更新 .dark 之后）实时采样 DOM CSS 变量
  React.useEffect(() => {
    const freshTokens = collectConsoleThemeTokens(theme)
    themeRef.current = theme
    themeTokensRef.current = freshTokens
    bridgeRef.current?.pushEvent("theme.changed", { theme, themeTokens: freshTokens })
  }, [theme, accent, customAccent])

  // 上下文或载荷变化推送
  React.useEffect(() => {
    bridgeRef.current?.pushEvent("activeContext.changed", {
      activeWorkspaceId,
      initialPayload,
    })
  }, [activeWorkspaceId, initialPayload])

  // 当沙箱就绪且插件已授权 telemetry:read 时订阅宿主统一低频遥测推送
  const hasTelemetryGrant =
    plugin.enabled && telemetryAllowed
  React.useEffect(() => {
    if (phase !== "ready" || !hasTelemetryGrant || !registerTelemetryListener) {
      return
    }
    return registerTelemetryListener(plugin.id, (event, payload) => {
      bridgeRef.current?.pushEvent(event, payload)
    })
  }, [phase, hasTelemetryGrant, registerTelemetryListener, plugin.id])

  const triggerReload = React.useCallback(() => {
    setLocalReloadNonce((n) => n + 1)
  }, [])

  async function handleDisablePlugin() {
    if (disabling) return
    setDisabling(true)
    try {
      await pluginsApi.disable(plugin.id)
      toast.add({ title: `已停用「${plugin.name || plugin.id}」`, type: "info" })
      onDisabled?.()
    } catch (err) {
      toast.add({
        title: "停用插件失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setDisabling(false)
    }
  }

  const canRollback = Boolean(
    (plugin.canRollback || plugin.previousVersion) &&
      plugin.source !== "builtin" &&
      plugin.trustTier !== "builtin"
  )

  return (
    <PluginSandboxErrorBoundary onReset={triggerReload}>
      <div className={cn("relative flex h-full min-h-0 flex-1 flex-col bg-background", className)}>
        {themedBundleHtml && phase !== "error" && phase !== "timeout" && (
          <iframe
            ref={iframeRef}
            title={panel.title || plugin.name || plugin.id}
            sandbox="allow-scripts allow-forms"
            referrerPolicy="no-referrer"
            srcDoc={themedBundleHtml}
            className={cn(
              "h-full w-full flex-1 border-0 bg-transparent",
              phase === "loading" && "pointer-events-none opacity-0"
            )}
          />
        )}

        {phase === "loading" && (
          <div className="absolute inset-0 flex flex-col gap-3 bg-background p-5">
            <Skeleton className="h-7 w-40 rounded-md" />
            <Skeleton className="h-24 w-full rounded-xl" />
            <Skeleton className="h-36 w-full rounded-xl" />
          </div>
        )}

        {(phase === "timeout" || phase === "error") && (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <AlertTriangleIcon className="size-8 text-warning" />
            <div className="text-sm font-medium text-foreground">
              {phase === "timeout" ? "面板加载超时" : "面板加载失败"}
            </div>
            {errorMessage && (
              <p className="max-w-sm text-xs text-muted-foreground">{errorMessage}</p>
            )}
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <Button type="button" size="sm" variant="outline" onClick={triggerReload}>
                <RefreshCwIcon data-icon="inline-start" />
                重新加载
              </Button>
              {phase === "timeout" && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => onOpenLogs(plugin)}
                >
                  查看日志
                </Button>
              )}
              {phase === "error" && canRollback && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onRequestRollback(plugin)}
                >
                  <RotateCcwIcon data-icon="inline-start" />
                  回滚上一版本
                </Button>
              )}
              {phase === "error" && (
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  disabled={disabling}
                  onClick={() => void handleDisablePlugin()}
                >
                  <PowerOffIcon data-icon="inline-start" />
                  停用该插件
                </Button>
              )}
            </div>
          </div>
        )}

        {deniedCapabilityHint && phase === "ready" && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-800 dark:text-amber-200">
            <div className="flex items-center gap-1.5">
              <ShieldAlertIcon className="size-3.5 shrink-0" />
              <span>该插件尝试访问未授权能力</span>
            </div>
            <button
              type="button"
              onClick={() => onOpenAudit(plugin)}
              className="cursor-pointer font-medium hover:underline"
            >
              查看权限
            </button>
          </div>
        )}
      </div>
    </PluginSandboxErrorBoundary>
  )
}
