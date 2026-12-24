import * as React from "react"
import {
  BotIcon,
  BrainCircuitIcon,
  CalendarClockIcon,
  CommandIcon,
  ChevronsLeftRightIcon,
  Maximize2Icon,
  MessageSquareIcon,
  PuzzleIcon,
  RefreshCwIcon,
  SearchIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  UsersIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react"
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
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { toast } from "@/components/ui/toast"
import { PluginAuditDialog } from "@/components/plugins/plugin-audit-dialog"
import { PluginRollbackAlertDialog } from "@/components/plugins/plugin-confirm-dialogs"
import { ConsoleErrorBoundary } from "@/components/console-error-boundary"
import { PluginFloatingPetHost } from "@/components/plugins/plugin-floating-pet-host"
import { PluginLogsDialog } from "@/components/plugins/plugin-logs-dialog"
import { PluginPanelSandbox } from "@/components/plugins/plugin-panel-sandbox"
import { PluginSlotIcon } from "@/components/plugins/plugin-slot-icon"
import {
  hasPluginGrantedCapability,
  makePanelSlotKey,
  MAX_DRAWER_ALIVE_IFRAMES,
  matchesWhenExpression,
  normalizePanelLocation,
  PluginHostContext,
  resolvePanelIdFromSlotAction,
  touchLruSlotKeys,
  usePluginSlots,
  type NormalizedPanelLocation,
  type PluginCommandSlot,
  type PluginHostWorkspaceContext,
  type PluginMessageActionContext,
  type PluginMessageActionSlot,
  type PluginPanelSlot,
} from "@/lib/plugin-slot-registry"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useI18n } from "@/lib/i18n"
import { clampDrawerWidth, drawerCapacity, toggleDrawerWidth } from "@/lib/plugin-slot-helpers"
import { LIVE_OPTIONS, snapshotRunning, startTelemetrySync, type LiveSnapshot } from "@/lib/plugin-telemetry-sync"
import { consoleRealtime } from "@/lib/console-realtime"
import type { BridgeEventName } from "@/lib/plugin-host-bridge"
import { mapHttpErrorToBridgeCode, pluginsApi, type PluginView } from "@/lib/plugins-api"
import {
  EMPTY_PLUGIN_PET_SIGNALS,
  type PluginPetSignals,
} from "@/lib/plugin-pet-state"
import { cn } from "@/lib/utils"

interface ConfirmPromptRequest {
  pluginName: string
  title: string
  description?: string
  confirmText?: string
  resolve: (accepted: boolean) => void
}

interface QuickNavCommand {
  id: string
  label: string
  view: string
  keywords: string
  icon: React.ComponentType<{ className?: string }>
}

const QUICK_NAV_ITEMS: QuickNavCommand[] = [
  { id: "nav:sessions", label: "会话", view: "sessions", keywords: "chat sessions", icon: MessageSquareIcon },
  { id: "nav:taskbots", label: "小助手", view: "taskbots", keywords: "bots assistants", icon: BotIcon },
  { id: "nav:botgroups", label: "协作群", view: "botgroups", keywords: "groups botgroups", icon: UsersIcon },
  { id: "nav:skills", label: "技能", view: "skills", keywords: "skills mcp", icon: WrenchIcon },
  { id: "nav:plugins", label: "插件", view: "plugins", keywords: "plugins market", icon: PuzzleIcon },
  { id: "nav:automation", label: "定时任务", view: "automation", keywords: "automation cron", icon: CalendarClockIcon },
  { id: "nav:memory", label: "记忆", view: "memory", keywords: "memory", icon: BrainCircuitIcon },
  { id: "nav:providers", label: "模型服务", view: "providers", keywords: "providers models", icon: SlidersHorizontalIcon },
  { id: "nav:system", label: "系统管理", view: "system", keywords: "system settings", icon: SettingsIcon },
]

function isEditableElementFocused(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName.toLowerCase()
  if (tag === "input" || tag === "textarea" || tag === "select") return true
  return target.isContentEditable
}

export function PluginHostProvider({
  activeView,
  onNavigateView,
  onOpenPagePanel,
  hasRunningSession = false,
  petSignals = EMPTY_PLUGIN_PET_SIGNALS,
  children,
}: {
  activeView: string
  onNavigateView: (view: string) => void
  onOpenPagePanel?: (pluginId: string, panelId: string) => void
  hasRunningSession?: boolean
  petSignals?: PluginPetSignals
  children: React.ReactNode
}) {
  const {
    plugins,
    loading: loadingPlugins,
    refresh: refreshPlugins,
    drawerPanels,
    modalPanels,
    pagePanels,
    workspaceHeaderPanels,
    sidebarNavPanels,
    sidebarFooterPanels,
    composerToolbarPanels,
    statusBarPanels,
    allPanels,
    commands,
    messageActions,
  } = usePluginSlots(activeView)

  const [workspaceContext, setWorkspaceContext] = React.useState<PluginHostWorkspaceContext>({
    activeView,
  })
  React.useEffect(() => {
    setWorkspaceContext((prev) =>
      prev.activeView === activeView && prev.onNavigateView === onNavigateView
        ? prev
        : { ...prev, activeView, onNavigateView }
    )
  }, [activeView, onNavigateView])

  const { isEnglish } = useI18n()
  const [drawerOpen, setDrawerOpen] = React.useState(false)
  const [aliveDrawerKeys, setAliveDrawerKeys] = React.useState<string[]>([])
  const [activeDrawerKey, setActiveDrawerKey] = React.useState<string | null>(null)
  const [drawerWidth, setDrawerWidth] = React.useState(460)
  const [modalSlotKey, setModalSlotKey] = React.useState<string | null>(null)
  const [popoverSlotKey, setPopoverSlotKey] = React.useState<string | null>(null)
  const [slotPayloads, setSlotPayloads] = React.useState<Record<string, unknown>>({})
  const [slotReloadSignals, setSlotReloadSignals] = React.useState<Record<string, number>>({})

  // 全局 Cmd/Ctrl+K 命令面板
  const [paletteOpen, setPaletteOpen] = React.useState(false)
  const [paletteQuery, setPaletteQuery] = React.useState("")
  const [paletteIndex, setPaletteIndex] = React.useState(0)

  // ui.confirm 队列
  const [confirmQueue, setConfirmQueue] = React.useState<ConfirmPromptRequest[]>([])
  const activeConfirm = confirmQueue[0] ?? null

  // 审计/日志/回滚弹窗
  const [auditPlugin, setAuditPlugin] = React.useState<PluginView | null>(null)
  const [logsPlugin, setLogsPlugin] = React.useState<PluginView | null>(null)
  const [rollbackPlugin, setRollbackPlugin] = React.useState<PluginView | null>(null)
  const [rollingBack, setRollingBack] = React.useState(false)

  // 插件遥测共享推送与低频轮询：仅页面可见且存在已授权 telemetry:read 的活跃面板时激活
  const telemetryListenersRef = React.useRef<
    Map<string, Set<(event: BridgeEventName, payload: unknown) => void>>
  >(new Map())
  const [subscribedTelemetryIds, setSubscribedTelemetryIds] = React.useState<string[]>([])
  const [blockedTelemetryIds, setBlockedTelemetryIds] = React.useState<string[]>([])
  const syncRef = React.useRef<ReturnType<typeof startTelemetrySync>>(undefined)
  const runningRef = React.useRef(hasRunningSession)
  React.useEffect(() => {
    runningRef.current = hasRunningSession
    syncRef.current?.setRunning(hasRunningSession)
  }, [hasRunningSession])
  const [isPageVisible, setIsPageVisible] = React.useState(() =>
    typeof document === "undefined" ? true : document.visibilityState === "visible"
  )

  React.useEffect(() => {
    if (typeof document === "undefined") return
    const handleVisibility = () => {
      setIsPageVisible(document.visibilityState === "visible")
    }
    document.addEventListener("visibilitychange", handleVisibility)
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility)
    }
  }, [])

  React.useEffect(() => {
    setBlockedTelemetryIds((prev) => (prev.length === 0 ? prev : []))
  }, [plugins])

  const registerTelemetryListener = React.useCallback(
    (pluginId: string, listener: (event: BridgeEventName, payload: unknown) => void) => {
      let bucket = telemetryListenersRef.current.get(pluginId)
      if (!bucket) {
        bucket = new Set()
        telemetryListenersRef.current.set(pluginId, bucket)
      }
      bucket.add(listener)
      setSubscribedTelemetryIds(Array.from(telemetryListenersRef.current.keys()))
      setBlockedTelemetryIds((prev) =>
        prev.includes(pluginId) ? prev.filter((id) => id !== pluginId) : prev
      )
      return () => {
        const current = telemetryListenersRef.current.get(pluginId)
        if (!current) return
        current.delete(listener)
        if (current.size === 0) {
          telemetryListenersRef.current.delete(pluginId)
        }
        setSubscribedTelemetryIds(Array.from(telemetryListenersRef.current.keys()))
      }
    },
    []
  )

  const activeTelemetryIds = React.useMemo(
    () =>
      subscribedTelemetryIds.filter((id) => {
        if (blockedTelemetryIds.includes(id)) return false
        const matched = plugins.find((p) => p.id === id)
        return Boolean(
          matched &&
            matched.enabled &&
            !matched.needsPermissionConfirm &&
            hasPluginGrantedCapability(matched, "telemetry:read")
        )
      }),
    [subscribedTelemetryIds, blockedTelemetryIds, plugins]
  )

  // 列表刷新或同一插件多面板注册时，授权集合不变就复用在途请求与节流窗口。
  const telemetryKey = JSON.stringify(activeTelemetryIds)
  React.useEffect(() => {
    const ids: string[] = JSON.parse(telemetryKey)
    const forward = (id: string, payload: unknown) => {
      telemetryListenersRef.current.get(id)?.forEach(fn => fn("session.usage.updated", payload))
    }
    const sync = startTelemetrySync({
      visible: isPageVisible,
      active: ids.length > 0,
      running: runningRef.current,
      forward: payload => ids.forEach(id => forward(id, payload)),
      refreshPlugins: () => { void refreshPlugins() },
      async pull(signal) {
        let sawRunning = false
        for (const id of ids) {
          if (signal.aborted) break
          try {
            const live = await pluginsApi.rpc<LiveSnapshot>(id, "telemetry.getLive", LIVE_OPTIONS, signal)
            if (signal.aborted) break
            sawRunning ||= snapshotRunning(live)
            if (live) forward(id, { liveSnapshot: live })
          } catch (err) {
            if (signal.aborted) break
            const { code } = mapHttpErrorToBridgeCode(err)
            if (code === "PERMISSION_DENIED" || code === "PLUGIN_DISABLED" || code === "NOT_FOUND") {
              setBlockedTelemetryIds(prev => prev.includes(id) ? prev : [...prev, id])
            }
          }
        }
        return sawRunning
      },
    })
    if (!sync) return
    syncRef.current = sync
    const unsubscribe = consoleRealtime.subscribeTelemetry(sync.receive)
    return () => {
      syncRef.current = undefined
      sync.stop()
      unsubscribe()
    }
  }, [telemetryKey, isPageVisible, refreshPlugins])

  const slotByKey = React.useMemo(() => {
    const map = new Map<string, PluginPanelSlot>()
    for (const s of allPanels) map.set(s.key, s)
    return map
  }, [allPanels])

  // 插件被停用、卸载或熔断时自动撤销其存活面板（释放 sessionNonce 与 iframe）
  React.useEffect(() => {
    setAliveDrawerKeys((prev) => {
      const next = prev.filter((k) => slotByKey.has(k))
      if (next.length === prev.length) return prev
      return next
    })
    setActiveDrawerKey((prev) => {
      if (!prev || slotByKey.has(prev)) return prev
      const fallback = aliveDrawerKeys.findLast((k) => k !== prev && slotByKey.has(k)) ?? null
      if (!fallback) setDrawerOpen(false)
      return fallback
    })
    setModalSlotKey((prev) => (prev && !slotByKey.has(prev) ? null : prev))
  }, [slotByKey, aliveDrawerKeys])

  const openPanel = React.useCallback(
    (
      pluginId: string,
      panelId: string,
      opts?: {
        location?: NormalizedPanelLocation
        openMode?: PluginPanelSlot["openMode"]
        payload?: unknown
      }
    ) => {
      const key = makePanelSlotKey(pluginId, panelId)
      const slot = slotByKey.get(key)
      if (!slot) {
        toast.add({ title: "对应插件面板未启用或不可用", type: "warning" })
        return
      }
      if (opts?.payload !== undefined) {
        setSlotPayloads((prev) => ({ ...prev, [key]: opts.payload }))
      }
      const targetMode =
        opts?.openMode ??
        (opts?.location === "modal"
          ? "modal"
          : opts?.location === "page"
            ? "page"
            : opts?.location === "workspace-drawer"
              ? "drawer"
              : slot.openMode)

      if (targetMode === "page") {
        setModalSlotKey(null)
        setPopoverSlotKey(null)
        onOpenPagePanel?.(pluginId, panelId)
        return
      }
      if (targetMode === "modal") {
        setPopoverSlotKey(null)
        setModalSlotKey(key)
        return
      }
      if (targetMode === "popover") {
        setModalSlotKey(null)
        setPopoverSlotKey((prev) => (prev === key ? null : key))
        return
      }
      setPopoverSlotKey(null)
      setDrawerOpen(true)
      setActiveDrawerKey(key)
      setAliveDrawerKeys((prev) => touchLruSlotKeys(prev, key, MAX_DRAWER_ALIVE_IFRAMES).nextKeys)
    },
    [slotByKey, onOpenPagePanel]
  )

  const selectDrawerTab = React.useCallback((key: string) => {
    setActiveDrawerKey(key)
    setAliveDrawerKeys((prev) => touchLruSlotKeys(prev, key, MAX_DRAWER_ALIVE_IFRAMES).nextKeys)
  }, [])

  const closeDrawerTab = React.useCallback(
    (key: string) => {
      setAliveDrawerKeys((prev) => {
        const next = prev.filter((item) => item !== key)
        if (activeDrawerKey === key) {
          const fallback = next[next.length - 1] ?? null
          setActiveDrawerKey(fallback)
          if (!fallback) setDrawerOpen(false)
        }
        return next
      })
    },
    [activeDrawerKey]
  )

  const closeDrawer = React.useCallback(() => {
    setDrawerOpen(false)
  }, [])

  const promoteDrawerToModal = React.useCallback(
    (key: string) => {
      setDrawerOpen(false)
      closeDrawerTab(key)
      setModalSlotKey(key)
    },
    [closeDrawerTab]
  )

  const closeModal = React.useCallback(() => {
    setModalSlotKey(null)
  }, [])

  const closePopover = React.useCallback(() => {
    setPopoverSlotKey(null)
  }, [])

  const executeCommand = React.useCallback(
    async (slot: PluginCommandSlot, args?: unknown) => {
      const { plugin, command } = slot
      const directPanelId = resolvePanelIdFromSlotAction(command)
      if (directPanelId) {
        openPanel(plugin.id, directPanelId, { payload: args })
        return
      }
      try {
        const res = await pluginsApi.rpc<{
          message?: string
          openPanel?: { panelId?: string; location?: NormalizedPanelLocation; payload?: unknown }
        }>(plugin.id, command.handler || "commands.execute", {
          commandId: command.id,
          args,
          workspaceContext: {
            activeView: workspaceContext.activeView,
            workspaceId: workspaceContext.workspaceId,
            sessionId: workspaceContext.sessionId,
            botGroupId: workspaceContext.botGroupId,
          },
        })
        if (res?.openPanel?.panelId) {
          openPanel(plugin.id, res.openPanel.panelId, {
            location: normalizePanelLocation(res.openPanel.location),
            payload: res.openPanel.payload ?? args,
          })
          return
        }
        toast.add({
          title: res?.message || `已执行「${command.title}」`,
          type: "success",
        })
      } catch (err) {
        toast.add({
          title: `执行「${command.title}」失败`,
          description: err instanceof Error ? err.message : "请检查插件状态或权限",
          type: "error",
        })
      }
    },
    [openPanel, workspaceContext]
  )

  const executeMessageAction = React.useCallback(
    async (slot: PluginMessageActionSlot, ctx: PluginMessageActionContext) => {
      const { plugin, action } = slot
      const directPanelId = resolvePanelIdFromSlotAction(action)
      if (directPanelId) {
        openPanel(plugin.id, directPanelId, { payload: { message: ctx } })
        return
      }
      try {
        const res = await pluginsApi.rpc<{
          message?: string
          openPanel?: { panelId?: string; location?: NormalizedPanelLocation; payload?: unknown }
        }>(plugin.id, action.handler || "messageActions.execute", {
          actionId: action.id,
          message: ctx,
        })
        if (res?.openPanel?.panelId) {
          openPanel(plugin.id, res.openPanel.panelId, {
            location: normalizePanelLocation(res.openPanel.location),
            payload: res.openPanel.payload ?? { message: ctx },
          })
          return
        }
        toast.add({
          title: res?.message || `已执行「${action.title}」`,
          type: "success",
        })
      } catch (err) {
        toast.add({
          title: `执行「${action.title}」失败`,
          description: err instanceof Error ? err.message : "请稍后重试",
          type: "error",
        })
      }
    },
    [openPanel]
  )

  const handleConfirmRequest = React.useCallback(
    (input: {
      pluginName: string
      title: string
      description?: string
      confirmText?: string
    }) =>
      new Promise<boolean>((resolve) => {
        setConfirmQueue((prev) => [...prev, { ...input, resolve }])
      }),
    []
  )

  const resolveCurrentConfirm = React.useCallback(
    (accepted: boolean) => {
      if (!activeConfirm) return
      activeConfirm.resolve(accepted)
      setConfirmQueue((prev) => prev.slice(1))
    },
    [activeConfirm]
  )

  // 全局 Cmd/Ctrl+K 监听与 Esc 抽屉收起
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        setPaletteOpen((prev) => !prev)
        setPaletteQuery("")
        setPaletteIndex(0)
        return
      }
      if (
        e.key === "Escape" &&
        drawerOpen &&
        !paletteOpen &&
        !modalSlotKey &&
        !activeConfirm &&
        !isEditableElementFocused(e.target)
      ) {
        setDrawerOpen(false)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [drawerOpen, paletteOpen, modalSlotKey, activeConfirm])

  // 命令面板条目过滤
  const normalizedPaletteQuery = paletteQuery.trim().toLowerCase()
  const filteredNavItems = React.useMemo(() => {
    if (!normalizedPaletteQuery) return QUICK_NAV_ITEMS
    return QUICK_NAV_ITEMS.filter(
      (item) =>
        item.label.toLowerCase().includes(normalizedPaletteQuery) ||
        item.keywords.toLowerCase().includes(normalizedPaletteQuery)
    )
  }, [normalizedPaletteQuery])

  const filteredCommands = React.useMemo(() => {
    const scoped = commands.filter((c) => matchesWhenExpression(c.command.when, activeView))
    if (!normalizedPaletteQuery) return scoped
    return scoped.filter(
      (c) =>
        c.command.title.toLowerCase().includes(normalizedPaletteQuery) ||
        (c.plugin.name || c.plugin.id).toLowerCase().includes(normalizedPaletteQuery)
    )
  }, [commands, activeView, normalizedPaletteQuery])

  type PaletteEntry =
    | { type: "nav"; item: QuickNavCommand }
    | { type: "cmd"; slot: PluginCommandSlot }

  const flatEntries: PaletteEntry[] = React.useMemo(
    () => [
      ...filteredNavItems.map((item) => ({ type: "nav" as const, item })),
      ...filteredCommands.map((slot) => ({ type: "cmd" as const, slot })),
    ],
    [filteredNavItems, filteredCommands]
  )

  React.useEffect(() => {
    setPaletteIndex(0)
  }, [paletteQuery])

  const runPaletteEntry = React.useCallback(
    (entry: PaletteEntry | undefined) => {
      if (!entry) return
      setPaletteOpen(false)
      if (entry.type === "nav") {
        onNavigateView(entry.item.view)
        return
      }
      void executeCommand(entry.slot)
    },
    [onNavigateView, executeCommand]
  )

  // 抽屉左边缘拖拽调宽（420~680px）
  const handleStartResize = (e: React.PointerEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const startWidth = drawerWidth
    const onMove = (ev: PointerEvent) => {
      const next = clampDrawerWidth(startWidth + startX - ev.clientX, window.innerWidth)
      setDrawerWidth(next)
    }
    const onUp = () => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
    }
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
  }

  async function handleConfirmRollback(plugin: PluginView) {
    if (rollingBack) return
    setRollingBack(true)
    try {
      await pluginsApi.rollbackPlugin(plugin.id)
      await refreshPlugins()
      setRollbackPlugin(null)
      toast.add({ title: `已将「${plugin.name || plugin.id}」回滚至上一版本`, type: "success" })
    } catch (err) {
      toast.add({
        title: "回滚失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setRollingBack(false)
    }
  }

  const contextValue = React.useMemo(
    () => ({
      plugins,
      loadingPlugins,
      drawerPanels,
      modalPanels,
      pagePanels,
      workspaceHeaderPanels,
      sidebarNavPanels,
      sidebarFooterPanels,
      composerToolbarPanels,
      statusBarPanels,
      allPanels,
      commands,
      messageActions,
      drawerOpen,
      activeDrawerKey,
      aliveDrawerKeys,
      modalSlotKey,
      popoverSlotKey,
      slotPayloads,
      workspaceContext,
      setWorkspaceContext,
      openPanel,
      selectDrawerTab,
      closeDrawerTab,
      closeDrawer,
      promoteDrawerToModal,
      closeModal,
      closePopover,
      executeCommand,
      executeMessageAction,
      requestConfirm: handleConfirmRequest,
      registerTelemetryListener,
      openCommandPalette: () => {
        setPaletteOpen(true)
        setPaletteQuery("")
      },
    }),
    [
      plugins,
      loadingPlugins,
      drawerPanels,
      modalPanels,
      pagePanels,
      workspaceHeaderPanels,
      sidebarNavPanels,
      sidebarFooterPanels,
      composerToolbarPanels,
      statusBarPanels,
      allPanels,
      commands,
      messageActions,
      drawerOpen,
      activeDrawerKey,
      aliveDrawerKeys,
      modalSlotKey,
      popoverSlotKey,
      slotPayloads,
      workspaceContext,
      openPanel,
      selectDrawerTab,
      closeDrawerTab,
      closeDrawer,
      promoteDrawerToModal,
      closeModal,
      closePopover,
      executeCommand,
      executeMessageAction,
      handleConfirmRequest,
      registerTelemetryListener,
    ]
  )

  const widthLabel = drawerWidth > 520
    ? (isEnglish ? "Narrow drawer" : "缩窄抽屉")
    : (isEnglish ? "Widen drawer" : "加宽抽屉")
  // 独立页与浮层优先占用全局名额，超限时只淘汰最久未使用的抽屉。
  const capacity = drawerCapacity(activeView === "plugin-page", !!modalSlotKey, !!popoverSlotKey)
  const drawerKeys = aliveDrawerKeys.slice(-capacity)
  // 页签按 LRU 排列，沙箱按固定键序挂载。移动已有 DOM 节点会让 Chrome 重建 iframe。
  const mountedDrawerKeys = [...drawerKeys].sort()
  React.useEffect(() => {
    if (aliveDrawerKeys.length > capacity) setAliveDrawerKeys(keys => keys.slice(-capacity))
  }, [capacity, aliveDrawerKeys.length])
  const activeDrawerSlot = activeDrawerKey ? slotByKey.get(activeDrawerKey) ?? null : null
  const activeModalSlot = modalSlotKey ? slotByKey.get(modalSlotKey) ?? null : null
  const activePopoverSlot = popoverSlotKey ? slotByKey.get(popoverSlotKey) ?? null : null

  return (
    <PluginHostContext.Provider value={contextValue}>
      {children}

      <ConsoleErrorBoundary scope="chrome" variant="silent" resetKeys={[activeView]}>
        <PluginFloatingPetHost
          plugins={plugins}
          signals={petSignals}
          activeView={activeView}
          drawerOpen={drawerOpen}
          drawerWidth={drawerWidth}
          onNavigateView={onNavigateView}
        />
      </ConsoleErrorBoundary>

      {/* 工作区右侧保活抽屉（最多 3 个活跃 iframe，支持 420~680px 拖宽、窄屏全屏） */}
      {aliveDrawerKeys.length > 0 && (
        <aside
          aria-hidden={!drawerOpen}
          style={{ "--plugin-drawer-w": `${drawerWidth}px` } as React.CSSProperties}
          className={cn(
            "fixed inset-y-0 right-0 z-40 flex w-full flex-col border-l border-border/80 bg-background shadow-2xl transition-transform duration-200 md:w-[var(--plugin-drawer-w)] md:max-w-[calc(100vw-32px)]",
            drawerOpen ? "translate-x-0" : "pointer-events-none translate-x-full"
          )}
        >
          {/* 左边缘拖拽条 */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="调整插件抽屉宽度"
            onPointerDown={handleStartResize}
            className="absolute inset-y-0 -left-1 hidden w-2 cursor-col-resize md:block"
          />

          {/* 抽屉顶栏：保活 Tab 条（最多 3 个） + 刷新 / 弹窗放大 / 关闭 */}
          <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3">
            <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
              {drawerKeys.map((key) => {
                const s = slotByKey.get(key)
                if (!s) return null
                const isActive = key === activeDrawerKey
                return (
                  <div
                    key={key}
                    className={cn(
                      "group flex max-w-44 shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs transition-colors",
                      isActive
                        ? "bg-accent font-medium text-accent-foreground"
                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => selectDrawerTab(key)}
                      className="cursor-pointer truncate"
                    >
                      {s.panel.title || s.plugin.name}
                    </button>
                    <button
                      type="button"
                      aria-label={`关闭 ${s.panel.title || s.plugin.name}`}
                      onClick={() => closeDrawerTab(key)}
                      className="cursor-pointer opacity-60 hover:opacity-100"
                    >
                      <XIcon className="size-3" />
                    </button>
                  </div>
                )
              })}
            </div>

            {activeDrawerSlot && (
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label="刷新面板"
                  onClick={() =>
                    setSlotReloadSignals((prev) => ({
                      ...prev,
                      [activeDrawerSlot.key]: (prev[activeDrawerSlot.key] ?? 0) + 1,
                    }))
                  }
                >
                  <RefreshCwIcon className="size-3.5" />
                </Button>
                <Tooltip>
                  <TooltipTrigger render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      className="hidden md:inline-flex"
                      aria-label={widthLabel}
                      onClick={() => setDrawerWidth(width => toggleDrawerWidth(width, window.innerWidth))}
                    >
                      <ChevronsLeftRightIcon className="size-3.5" />
                    </Button>
                  } />
                  <TooltipContent>{widthLabel}</TooltipContent>
                </Tooltip>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label="弹窗放大"
                  onClick={() => promoteDrawerToModal(activeDrawerSlot.key)}
                >
                  <Maximize2Icon className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label="收起抽屉"
                  onClick={closeDrawer}
                >
                  <XIcon className="size-4" />
                </Button>
              </div>
            )}
          </div>

          <div className="relative min-h-0 flex-1">
            {mountedDrawerKeys.map((key) => {
              const s = slotByKey.get(key)
              if (!s) return null
              const isActive = key === activeDrawerKey
              return (
                <div
                  key={key}
                  className={isActive ? "flex h-full flex-col" : "hidden"}
                  aria-hidden={!isActive}
                >
                  <PluginPanelSandbox
                    plugin={s.plugin}
                    panel={s.panel}
                    initialPayload={slotPayloads[key]}
                    activeWorkspaceId={workspaceContext.workspaceId}
                    reloadSignal={slotReloadSignals[key] ?? 0}
                    onOpenFile={workspaceContext.onOpenFile}
                    onOpenPanel={(panelId, payload) =>
                      openPanel(s.plugin.id, panelId, { payload })
                    }
                    onRunCommand={async (cmdId, args) => {
                      const matched = commands.find(
                        (c) => c.plugin.id === s.plugin.id && c.command.id === cmdId
                      )
                      if (matched) await executeCommand(matched, args)
                    }}
                    onConfirmRequest={handleConfirmRequest}
                    onOpenAudit={setAuditPlugin}
                    onOpenLogs={setLogsPlugin}
                    onRequestRollback={setRollbackPlugin}
                    onDisabled={() => void refreshPlugins()}
                  />
                </div>
              )
            })}
          </div>
        </aside>
      )}

      {/* 居中宽屏工作台弹窗（max-w-5xl h-[82vh]） */}
      <Dialog
        open={Boolean(activeModalSlot)}
        onOpenChange={(next) => {
          if (!next) closeModal()
        }}
      >
        <DialogContent className="flex h-[82vh] max-w-5xl flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl">
          {activeModalSlot && (
            <>
              <DialogHeader className="flex shrink-0 flex-row items-center justify-between border-b border-border/60 px-4 py-3">
                <div className="flex items-center gap-2">
                  <DialogTitle className="text-sm font-semibold">
                    {activeModalSlot.panel.title || activeModalSlot.plugin.name}
                  </DialogTitle>
                  <Badge variant="outline" className="h-5 px-1.5 text-[11px] font-normal">
                    {activeModalSlot.plugin.name || activeModalSlot.plugin.id}
                  </Badge>
                </div>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label="刷新面板"
                  className="mr-6"
                  onClick={() =>
                    setSlotReloadSignals((prev) => ({
                      ...prev,
                      [activeModalSlot.key]: (prev[activeModalSlot.key] ?? 0) + 1,
                    }))
                  }
                >
                  <RefreshCwIcon className="size-3.5" />
                </Button>
              </DialogHeader>
              <PluginPanelSandbox
                plugin={activeModalSlot.plugin}
                panel={activeModalSlot.panel}
                initialPayload={slotPayloads[activeModalSlot.key]}
                activeWorkspaceId={workspaceContext.workspaceId}
                reloadSignal={slotReloadSignals[activeModalSlot.key] ?? 0}
                onOpenFile={workspaceContext.onOpenFile}
                onOpenPanel={(panelId, payload) =>
                  openPanel(activeModalSlot.plugin.id, panelId, { payload })
                }
                onRunCommand={async (cmdId, args) => {
                  const matched = commands.find(
                    (c) => c.plugin.id === activeModalSlot.plugin.id && c.command.id === cmdId
                  )
                  if (matched) await executeCommand(matched, args)
                }}
                onConfirmRequest={handleConfirmRequest}
                onOpenAudit={setAuditPlugin}
                onOpenLogs={setLogsPlugin}
                onRequestRollback={setRollbackPlugin}
                onDisabled={() => void refreshPlugins()}
              />
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* 轻浮层载体（openMode: "popover"，锚定工作区右下角展示快速查看面板） */}
      {activePopoverSlot && (
        <section
          role="dialog"
          aria-label={activePopoverSlot.panel.title || activePopoverSlot.plugin.name}
          className="fixed right-4 bottom-9 z-40 flex h-[min(600px,80vh)] w-[440px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-xl border border-border/80 bg-background shadow-2xl"
        >
          <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3">
            <div className="flex min-w-0 items-center gap-2">
              <PluginSlotIcon
                logo={activePopoverSlot.logoSrc}
                icon={activePopoverSlot.panel.icon}
              />
              <span className="truncate text-xs font-semibold">
                {activePopoverSlot.panel.title || activePopoverSlot.plugin.name}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label="刷新面板"
                onClick={() =>
                  setSlotReloadSignals((prev) => ({
                    ...prev,
                    [activePopoverSlot.key]: (prev[activePopoverSlot.key] ?? 0) + 1,
                  }))
                }
              >
                <RefreshCwIcon className="size-3.5" />
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label="弹窗放大"
                onClick={() => {
                  const target = activePopoverSlot
                  closePopover()
                  setModalSlotKey(target.key)
                }}
              >
                <Maximize2Icon className="size-3.5" />
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label="关闭"
                onClick={closePopover}
              >
                <XIcon className="size-3.5" />
              </Button>
            </div>
          </div>
          <div className="relative flex min-h-0 flex-1 flex-col">
            <PluginPanelSandbox
              plugin={activePopoverSlot.plugin}
              panel={activePopoverSlot.panel}
              initialPayload={slotPayloads[activePopoverSlot.key]}
              activeWorkspaceId={workspaceContext.workspaceId}
              reloadSignal={slotReloadSignals[activePopoverSlot.key] ?? 0}
              onOpenFile={workspaceContext.onOpenFile}
              onOpenPanel={(panelId, payload) =>
                openPanel(activePopoverSlot.plugin.id, panelId, { payload })
              }
              onRunCommand={async (cmdId, args) => {
                const matched = commands.find(
                  (c) => c.plugin.id === activePopoverSlot.plugin.id && c.command.id === cmdId
                )
                if (matched) await executeCommand(matched, args)
              }}
              onConfirmRequest={handleConfirmRequest}
              onOpenAudit={setAuditPlugin}
              onOpenLogs={setLogsPlugin}
              onRequestRollback={setRollbackPlugin}
              onDisabled={() => void refreshPlugins()}
            />
          </div>
        </section>
      )}

      {/* 全局 Cmd/Ctrl + K 命令面板 */}
      <Dialog
        open={paletteOpen}
        onOpenChange={(next) => {
          setPaletteOpen(next)
        }}
      >
        <DialogContent
          showCloseButton={false}
          className="top-[22%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-lg"
        >
          <div className="flex items-center gap-2 border-b border-border/60 px-3">
            <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
            <Input
              autoFocus
              value={paletteQuery}
              onChange={(e) => setPaletteQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault()
                  if (flatEntries.length > 0) {
                    setPaletteIndex((i) => (i + 1) % flatEntries.length)
                  }
                } else if (e.key === "ArrowUp") {
                  e.preventDefault()
                  if (flatEntries.length > 0) {
                    setPaletteIndex((i) => (i - 1 + flatEntries.length) % flatEntries.length)
                  }
                } else if (e.key === "Enter") {
                  e.preventDefault()
                  runPaletteEntry(flatEntries[paletteIndex])
                }
              }}
              placeholder="搜索页面或插件命令…"
              aria-label="全局命令搜索"
              className="h-11 rounded-none border-0 bg-transparent px-0 text-sm shadow-none focus-visible:border-transparent focus-visible:ring-0 dark:bg-transparent"
            />
            <kbd className="shrink-0 rounded border border-border/70 bg-muted/50 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
              Esc
            </kbd>
          </div>

          <ScrollArea className="max-h-80">
            {flatEntries.length === 0 ? (
              <div className="px-4 py-10 text-center text-xs text-muted-foreground">
                无匹配命令
              </div>
            ) : (
              <div className="flex flex-col gap-3 p-2">
                {filteredNavItems.length > 0 && (
                  <div className="flex flex-col gap-0.5">
                    <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
                      快速导航
                    </div>
                    {filteredNavItems.map((item, idx) => {
                      const Icon = item.icon
                      const isSelected = idx === paletteIndex
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onMouseEnter={() => setPaletteIndex(idx)}
                          onClick={() => runPaletteEntry({ type: "nav", item })}
                          className={cn(
                            "flex w-full cursor-pointer items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs transition-colors",
                            isSelected
                              ? "bg-accent text-accent-foreground"
                              : "text-foreground hover:bg-muted/60"
                          )}
                        >
                          <span className="flex items-center gap-2">
                            <Icon className="size-3.5 text-muted-foreground" />
                            <span>{item.label}</span>
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}

                {filteredCommands.length > 0 && (
                  <div className="flex flex-col gap-0.5">
                    <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
                      插件命令
                    </div>
                    {filteredCommands.map((slot, cIdx) => {
                      const flatIdx = filteredNavItems.length + cIdx
                      const isSelected = flatIdx === paletteIndex
                      return (
                        <button
                          key={slot.key}
                          type="button"
                          onMouseEnter={() => setPaletteIndex(flatIdx)}
                          onClick={() => runPaletteEntry({ type: "cmd", slot })}
                          className={cn(
                            "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors",
                            isSelected
                              ? "bg-accent text-accent-foreground"
                              : "text-foreground hover:bg-muted/60"
                          )}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <CommandIcon className="size-3.5 shrink-0 text-muted-foreground" />
                            <span className="truncate">{slot.command.title}</span>
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5">
                            <Badge variant="outline" className="h-4 px-1 text-[10px] font-normal">
                              {slot.plugin.name || slot.plugin.id}
                            </Badge>
                            {slot.command.shortcut && (
                              <kbd className="rounded border border-border/70 bg-muted/50 px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
                                {slot.command.shortcut}
                              </kbd>
                            )}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )}
          </ScrollArea>
        </DialogContent>
      </Dialog>

      {/* ui.confirm 宿主确认弹框 */}
      <AlertDialog
        open={Boolean(activeConfirm)}
        onOpenChange={(next) => {
          if (!next) resolveCurrentConfirm(false)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{activeConfirm?.title}</AlertDialogTitle>
            {activeConfirm?.description && (
              <AlertDialogDescription>{activeConfirm.description}</AlertDialogDescription>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => resolveCurrentConfirm(false)}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction onClick={() => resolveCurrentConfirm(true)}>
              {activeConfirm?.confirmText || "确认"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <PluginAuditDialog
        plugin={auditPlugin}
        onOpenChange={(next) => {
          if (!next) setAuditPlugin(null)
        }}
      />

      <PluginLogsDialog
        plugin={logsPlugin}
        onOpenChange={(next) => {
          if (!next) setLogsPlugin(null)
        }}
        onRefresh={() => void refreshPlugins()}
        onResetCircuit={async (target) => {
          await pluginsApi.resetHooks(target.id)
          await refreshPlugins()
        }}
      />

      <PluginRollbackAlertDialog
        plugin={rollbackPlugin}
        pending={rollingBack}
        onOpenChange={(next) => {
          if (!next) setRollbackPlugin(null)
        }}
        onConfirm={handleConfirmRollback}
      />
    </PluginHostContext.Provider>
  )
}
