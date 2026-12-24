import { Empty } from "@/components/ui/empty"
import type { SpeedResult } from "@/lib/model-speed"
import * as React from "react"
import {
  ArrowUpDownIcon,
  ChevronDownIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  TerminalIcon,
  XIcon,
} from "lucide-react"
import { CliRuntimeCenter, hasRuntimeUpdate } from "@/components/cli-runtime-center"
import { fetchModelCatalog } from "@/components/model-picker-popover"
import {
  AddProviderDialog,
  CodexImportDialog,
  type ProviderAddType,
} from "@/components/provider-add-dialogs"
import {
  PresetProviderCard,
  ProviderCard,
  type CardTestFeedback,
} from "@/components/provider-card"
import {
  ProviderEditSheet,
  type ActionBannerState,
} from "@/components/provider-edit-drawer"
import {
  QuickConnectPresetDialog,
  type QuickConnectResult,
} from "@/components/provider-preset-quick-dialog"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { Sheet, SheetContent } from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { VoucherRedeemCard } from "@/components/voucher-redeem-card"
import { GatewayApiError } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import {
  platformApi,
  type ExtensionSource,
  type ProviderConfigItem,
  type RuntimeStatusInfo,
  type UsageAnalytics,
} from "@/lib/platform-api"
import {
  providerTypeLabel,
  usesCliDefaults,
  type ProviderDetailTab,
  type SummaryCatalogProvider,
} from "@/lib/provider-form-utils"
import {
  DOMESTIC_PRESETS,
  findProvidersForPreset,
  isCliProviderType,
  matchExtensionSourcesForProvider,
  matchPresetForProvider,
  RELAY_PRESETS,
  type ProviderPreset,
} from "@/lib/provider-presets"
import {
  buildProviderOrderSnapshot,
  isProviderOrderDirty,
  mergeSnapshotWithProviders,
  orderProvidersBySnapshot,
  prependProviderIdsToSnapshot,
} from "@/lib/provider-order-snapshot"
import { cn } from "@/lib/utils"

type ProviderFilterGroup = "all" | "cli" | "api" | "enabled"

const PRESETS_COLLAPSED_STORAGE_KEY = "rcodex.providers.presetsCollapsed"

function readInitialPresetsCollapsed(): boolean {
  try {
    return window.localStorage.getItem(PRESETS_COLLAPSED_STORAGE_KEY) === "true"
  } catch {
    return false
  }
}

function writePresetsCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(PRESETS_COLLAPSED_STORAGE_KEY, collapsed ? "true" : "false")
  } catch {
    // 忽略受限环境 localStorage 异常
  }
}

/**
 * Console 模型源主视图：
 * - 顶部轻量工具条：标题 + 启用计数 + 搜索 + 分组筛选 + CLI 运行时抽屉入口 + 添加模型源；
 * - 区域 A（我的模型源）：3 列响应式卡片网格，每张卡片点击打开 720px 右侧编辑抽屉；
 * - 区域 B（推荐模型源 · 填 Key 即用）：官方直连置顶 + 第三方中转，折叠态持久化；
 * - 原独立扩展中心已收编进各 CLI Provider 编辑抽屉的「扩展」Tab。
 */
export function ProvidersView({
  onProvidersChanged,
}: {
  onProvidersChanged?: () => void
}) {
  const { isEnglish, t } = useI18n()

  const [providers, setProviders] = React.useState<ProviderConfigItem[]>([])
  const providersRef = React.useRef<ProviderConfigItem[]>(providers)
  const [extSources, setExtSources] = React.useState<ExtensionSource[]>([])
  const [runtimes, setRuntimes] = React.useState<RuntimeStatusInfo[]>([])
  const [usage, setUsage] = React.useState<UsageAnalytics | null>(null)
  const [usageAll, setUsageAll] = React.useState<UsageAnalytics | null>(null)
  const [summaryCatalogs, setSummaryCatalogs] = React.useState<SummaryCatalogProvider[]>([])

  const [loading, setLoading] = React.useState(true)
  const [runtimesLoading, setRuntimesLoading] = React.useState(true)
  const [refreshing, setRefreshing] = React.useState(false)
  const [loadError, setLoadError] = React.useState("")

  // 筛选与折叠状态
  const [searchQuery, setSearchQuery] = React.useState("")
  const [filterGroup, setFilterGroup] = React.useState<ProviderFilterGroup>("all")
  const filterGroupRef = React.useRef<ProviderFilterGroup>(filterGroup)
  const [presetsCollapsed, setPresetsCollapsed] = React.useState<boolean>(readInitialPresetsCollapsed)

  // 快照冻序与「已启用」Tab 宽限留驻（操作开关期间卡片原位 0 偏移）
  const [orderSnapshotIds, setOrderSnapshotIds] = React.useState<string[]>([])
  const [graceRetainedIds, setGraceRetainedIds] = React.useState<Record<string, boolean>>({})
  const graceRetainedIdsRef = React.useRef<Record<string, boolean>>(graceRetainedIds)
  React.useLayoutEffect(() => {
    providersRef.current = providers
    filterGroupRef.current = filterGroup
    graceRetainedIdsRef.current = graceRetainedIds
  })

  // 卡片级状态锁与高亮
  const [togglingIds, setTogglingIds] = React.useState<Record<string, boolean>>({})
  const togglingIdsRef = React.useRef<Record<string, boolean>>({})
  const [justToggledIds, setJustToggledIds] = React.useState<Record<string, boolean>>({})
  const toggleFeedbackTimersRef = React.useRef<Record<string, number>>({})
  const [testingIds, setTestingIds] = React.useState<Record<string, boolean>>({})
  const [testFeedbackById, setTestFeedbackById] = React.useState<Record<string, CardTestFeedback>>({})
  const [highlightedIds, setHighlightedIds] = React.useState<string[]>([])
  const [voucherHighlightId, setVoucherHighlightId] = React.useState<string | null>(null)
  const cardRefs = React.useRef<Record<string, HTMLElement | null>>({})
  const providerListRequest = React.useRef(0)
  const highlightTimerRef = React.useRef<number | null>(null)

  // 编辑抽屉 & 快捷弹窗状态
  const [speedResults, setSpeedResults] = React.useState(new Map<string, SpeedResult>())
  const [editingProviderId, setEditingProviderId] = React.useState<string | null>(null)
  const [drawerInitialTab, setDrawerInitialTab] = React.useState<ProviderDetailTab>("connection")
  const [drawerInitialBanner, setDrawerInitialBanner] = React.useState<ActionBannerState | null>(null)
  const [quickConnectPreset, setQuickConnectPreset] = React.useState<ProviderPreset | null>(null)
  const [runtimeSheetOpen, setRuntimeSheetOpen] = React.useState(false)

  // 添加与导入弹窗
  const [addOpen, setAddOpen] = React.useState(false)
  const [addBusyType, setAddBusyType] = React.useState<ProviderAddType | "">("")
  const [importOpen, setImportOpen] = React.useState(false)

  // 删除两段式确认（409 被引用时升级强制删除）
  const [deleteTarget, setDeleteTarget] = React.useState<ProviderConfigItem | null>(null)
  const [deleteStep, setDeleteStep] = React.useState<"idle" | "confirm" | "force">("idle")
  const [deleteMessage, setDeleteMessage] = React.useState("")
  const [deleteBusy, setDeleteBusy] = React.useState(false)

  // CLI 运行时状态（保留在父视图，关闭 Drawer 不中断更新队列）
  const [checkingAllRuntimes, setCheckingAllRuntimes] = React.useState(false)
  const [runtimeLastCheckedAt, setRuntimeLastCheckedAt] = React.useState("")
  const [runtimeBusyIds, setRuntimeBusyIds] = React.useState<Record<string, boolean>>({})
  const [runtimeErrorsById, setRuntimeErrorsById] = React.useState<Record<string, string>>({})
  const [batchProgress, setBatchProgress] = React.useState<{
    currentIndex: number
    total: number
    currentLabel: string
    cancelling: boolean
  } | null>(null)
  const batchCancelRef = React.useRef(false)

  React.useEffect(() => {
    const feedbackTimers = toggleFeedbackTimersRef.current
    return () => {
      if (highlightTimerRef.current) {
        window.clearTimeout(highlightTimerRef.current)
      }
      for (const timerId of Object.values(feedbackTimers)) {
        window.clearTimeout(timerId)
      }
    }
  }, [])

  const triggerTogglePulse = React.useCallback((providerId: string) => {
    const reduceMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    if (reduceMotion) return
    const existingTimer = toggleFeedbackTimersRef.current[providerId]
    if (existingTimer) {
      window.clearTimeout(existingTimer)
    }
    setJustToggledIds((prev) => ({ ...prev, [providerId]: true }))
    toggleFeedbackTimersRef.current[providerId] = window.setTimeout(() => {
      delete toggleFeedbackTimersRef.current[providerId]
      setJustToggledIds((prev) => {
        if (!prev[providerId]) return prev
        const next = { ...prev }
        delete next[providerId]
        return next
      })
    }, 600)
  }, [])

  const syncCatalogs = React.useCallback(async (force = true) => {
    try {
      const [cat, summaryResp] = await Promise.allSettled([
        fetchModelCatalog(force),
        platformApi.getSummary(),
      ])
      if (summaryResp.status === "fulfilled") {
        const rawCatalog = (
          summaryResp.value as { modelCatalog?: { providers?: SummaryCatalogProvider[] } }
        )?.modelCatalog
        if (Array.isArray(rawCatalog?.providers)) {
          setSummaryCatalogs(rawCatalog.providers)
          return
        }
      }
      if (cat.status === "fulfilled") {
        setSummaryCatalogs(
          (cat.value || []).map((p) => ({
            provider: p.provider,
            providerConfigId: p.providerConfigId,
            providerType: p.providerType,
            models: (p.models || []).map((m) => ({ id: m.id })),
          }))
        )
      }
    } catch {
      // 模型目录拉取失败不阻塞主列表
    }
  }, [])

  const loadAll = React.useCallback(
    async (opts?: { silent?: boolean; prependIds?: string[] }) => {
      if (!opts?.silent) {
        setLoading(true)
        setRuntimesLoading(true)
      } else {
        setRefreshing(true)
      }
      setLoadError("")
      const listRequest = ++providerListRequest.current
      try {
        const [pRes, extRes, rtRes, uRes, uAllRes] = await Promise.allSettled([
          platformApi.listProviders(),
          platformApi.listExtensionSources(),
          platformApi.listRuntimes(),
          platformApi.getUsageAnalytics("30d"),
          platformApi.getUsageAnalytics("all"),
        ])

        if (listRequest === providerListRequest.current) {
          if (pRes.status === "fulfilled") {
            const loadedProviders = pRes.value.providers || []
            setProviders(loadedProviders)
            setGraceRetainedIds({})
            const prependIds = (opts?.prependIds || []).filter(Boolean)
            if (prependIds.length > 0) {
              setOrderSnapshotIds((prev) =>
                prependProviderIdsToSnapshot(
                  mergeSnapshotWithProviders(prev, loadedProviders),
                  prependIds
                )
              )
            } else {
              setOrderSnapshotIds(buildProviderOrderSnapshot(loadedProviders))
            }
          } else {
            const msg = pRes.reason instanceof Error ? pRes.reason.message : "加载模型源失败"
            setLoadError(msg)
          }
        }

        if (extRes.status === "fulfilled") {
          setExtSources(extRes.value.sources || [])
        }
        if (rtRes.status === "fulfilled") {
          setRuntimes(rtRes.value.runtimes || [])
        }
        if (uRes.status === "fulfilled") {
          setUsage(uRes.value)
        }
        if (uAllRes.status === "fulfilled") {
          setUsageAll(uAllRes.value)
        }

        await syncCatalogs(true)
      } finally {
        setLoading(false)
        setRuntimesLoading(false)
        setRefreshing(false)
      }
    },
    [syncCatalogs]
  )

  React.useEffect(() => {
    void loadAll()
  }, [loadAll])

  const triggerHighlightAndScroll = React.useCallback((targetIds: string | string[]) => {
    const ids = (Array.isArray(targetIds) ? targetIds : [targetIds]).filter(Boolean)
    if (ids.length === 0) return
    setHighlightedIds(ids)
    if (highlightTimerRef.current) {
      window.clearTimeout(highlightTimerRef.current)
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedIds([])
    }, 2500)
    window.requestAnimationFrame(() => {
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      cardRefs.current[ids[0]]?.scrollIntoView({ behavior: reduceMotion ? "instant" : "smooth", block: "nearest" })
    })
  }, [])

  const openEditDrawer = React.useCallback(
    (
      provider: ProviderConfigItem,
      tab: ProviderDetailTab = "connection",
      banner: ActionBannerState | null = null
    ) => {
      setEditingProviderId(provider.id)
      setDrawerInitialTab(tab)
      setDrawerInitialBanner(banner)
    },
    []
  )

  const handleCloseDrawer = React.useCallback(() => {
    setEditingProviderId(null)
    setDrawerInitialBanner(null)
  }, [])

  // ===== 区域 A：卡片快捷操作 =====
  const handleToggleCardEnabled = React.useCallback(
    async (provider: ProviderConfigItem, checked: boolean) => {
      const id = provider.id
      if (togglingIdsRef.current[id]) return
      togglingIdsRef.current[id] = true
      setTogglingIds((prev) => ({ ...prev, [id]: true }))

      const prevEnabled = provider.enabled
      const wasGraceRetained = Boolean(graceRetainedIdsRef.current[id])

      // 0ms 乐观切换本地启停状态；保持 orderSnapshotIds 冻结使卡片原位 0 偏移
      setProviders((prev) =>
        prev.map((item) => (item.id === id ? { ...item, enabled: checked } : item))
      )
      if (filterGroupRef.current === "enabled") {
        setGraceRetainedIds((prev) => {
          if (checked) {
            if (!prev[id]) return prev
            const next = { ...prev }
            delete next[id]
            return next
          }
          return { ...prev, [id]: true }
        })
      }
      triggerTogglePulse(id)

      try {
        const res = await platformApi.updateProvider(id, { enabled: checked })
        const nextProvider = res.provider || res.config || { ...provider, enabled: checked }
        setProviders((prev) =>
          prev.map((item) => (item.id === nextProvider.id ? nextProvider : item))
        )
        onProvidersChanged?.()
        void syncCatalogs(true)
        toast.add({
          title: checked
            ? `已启用「${nextProvider.displayName}」`
            : `已停用「${nextProvider.displayName}」`,
          type: "success",
        })
      } catch (err) {
        // 请求失败时平滑回滚至原状态与原宽限留驻集合，卡片位置仍在原地
        setProviders((prev) =>
          prev.map((item) => (item.id === id ? { ...item, enabled: prevEnabled } : item))
        )
        if (filterGroupRef.current === "enabled") {
          setGraceRetainedIds((prev) => {
            const next = { ...prev }
            if (wasGraceRetained) {
              next[id] = true
            } else {
              delete next[id]
            }
            return next
          })
        }
        const detail = err instanceof Error ? err.message.trim() : ""
        const title = detail
          ? detail.startsWith("切换状态失败")
            ? detail
            : `切换状态失败：${detail}`
          : "切换状态失败"
        toast.add({ title, type: "error" })
      } finally {
        delete togglingIdsRef.current[id]
        setTogglingIds((prev) => ({ ...prev, [id]: false }))
      }
    },
    [onProvidersChanged, syncCatalogs, triggerTogglePulse]
  )

  const handleCardTestConnection = React.useCallback(async (provider: ProviderConfigItem) => {
    if (testingIds[provider.id]) return
    setTestingIds((prev) => ({ ...prev, [provider.id]: true }))
    try {
      const res = await platformApi.testProvider(provider.id, {})
      const msgText = res.message || (res.ok ? "连接可用" : "连接测试未通过")
      setTestFeedbackById((prev) => ({
        ...prev,
        [provider.id]: {
          ok: res.ok,
          message: msgText,
          discoveredCount: res.models?.length,
        },
      }))
      if (res.ok) {
        toast.add({ title: `「${provider.displayName}」连接测试通过`, type: "success" })
      } else {
        toast.add({ title: msgText, type: "error" })
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "连接测试失败"
      setTestFeedbackById((prev) => ({
        ...prev,
        [provider.id]: { ok: false, message: msg },
      }))
      toast.add({ title: msg, type: "error" })
    } finally {
      setTestingIds((prev) => ({ ...prev, [provider.id]: false }))
    }
  }, [testingIds])

  const handleCardRefreshModels = React.useCallback(
    async (provider: ProviderConfigItem) => {
      if (testingIds[provider.id]) return
      setTestingIds((prev) => ({ ...prev, [provider.id]: true }))
      try {
        const res = await platformApi.refreshProviderModels(provider.id)
        const updated = res.config || provider
        const modelCount = Array.isArray(updated.models) ? updated.models.length : 0
        setProviders((prev) => prev.map((item) => (item.id === updated.id ? updated : item)))
        setTestFeedbackById((prev) => ({
          ...prev,
          [provider.id]: {
            ok: true,
            message: `已刷新 · 共 ${modelCount} 个模型`,
            discoveredCount: modelCount,
          },
        }))
        onProvidersChanged?.()
        await syncCatalogs(true)
        toast.add({ title: `已刷新「${provider.displayName}」模型列表`, type: "success" })
      } catch (err) {
        const msg = err instanceof Error ? err.message : "刷新模型失败"
        setTestFeedbackById((prev) => ({
          ...prev,
          [provider.id]: { ok: false, message: msg },
        }))
        toast.add({ title: msg, type: "error" })
      } finally {
        setTestingIds((prev) => ({ ...prev, [provider.id]: false }))
      }
    },
    [onProvidersChanged, syncCatalogs, testingIds]
  )

  const handleRequestDelete = React.useCallback((provider: ProviderConfigItem) => {
    setDeleteTarget(provider)
    setDeleteStep("confirm")
    setDeleteMessage("")
  }, [])

  const handleConfirmDelete = React.useCallback(async () => {
    if (!deleteTarget) return
    const force = deleteStep === "force"
    setDeleteBusy(true)
    try {
      await platformApi.deleteProvider(deleteTarget.id, force)
      const deletedId = deleteTarget.id
      const deletedName = deleteTarget.displayName
      setProviders((prev) => prev.filter((item) => item.id !== deletedId))
      setOrderSnapshotIds((prev) => prev.filter((id) => id !== deletedId))
      setGraceRetainedIds((prev) => {
        if (!prev[deletedId]) return prev
        const next = { ...prev }
        delete next[deletedId]
        return next
      })
      if (editingProviderId === deletedId) {
        setEditingProviderId(null)
        setDrawerInitialBanner(null)
      }
      setDeleteTarget(null)
      setDeleteStep("idle")
      setDeleteMessage("")
      onProvidersChanged?.()
      await syncCatalogs(true)
      toast.add({ title: `已删除「${deletedName}」`, type: "success" })
    } catch (err) {
      if (err instanceof GatewayApiError && err.status === 409 && !force) {
        setDeleteStep("force")
        setDeleteMessage(err.message)
      } else {
        const msg = err instanceof Error ? err.message : "删除模型源失败"
        toast.add({ title: msg, type: "error" })
      }
    } finally {
      setDeleteBusy(false)
    }
  }, [deleteStep, deleteTarget, editingProviderId, onProvidersChanged, syncCatalogs])

  // ===== 添加 Agent / 自定义源 =====
  const handleAddProviderType = React.useCallback(
    async (type: ProviderAddType) => {
      if (type === "codex-import") {
        setAddOpen(false)
        setImportOpen(true)
        return
      }
      if (type === "antigravity" || type === "deveco-code") {
        const existing = providers.find((p) => p.type === type)
        if (existing) {
          setAddOpen(false)
          triggerHighlightAndScroll(existing.id)
          toast.add({ title: "已添加，多账号请在现有卡片内切换", type: "info" })
          return
        }
      }
      setAddBusyType(type)
      try {
        const count = providers.filter((p) => p.type === type).length
        const baseName = providerTypeLabel(type)
        const displayName = count > 0 ? `${baseName} ${count + 1}` : baseName
        const res = await platformApi.createProvider({
          type,
          displayName,
          enabled: false,
        })
        const created = res.config
        setProviders((prev) => [...prev, created])
        setOrderSnapshotIds((prev) => prependProviderIdsToSnapshot(prev, [created.id]))
        setAddOpen(false)
        onProvidersChanged?.()
        await syncCatalogs(true)
        triggerHighlightAndScroll(created.id)
        openEditDrawer(created, "connection", {
          tone: "info",
          text: usesCliDefaults(created.type)
            ? "已添加，可先测试连接或直接启用。"
            : "已创建，请先填写接入配置后启用。",
        })
        toast.add({ title: `已添加「${created.displayName}」`, type: "success" })
      } catch (err) {
        if (
          err instanceof GatewayApiError &&
          (err.code === "provider_singleton_exists" ||
            (err.status === 409 &&
              /provider_singleton_exists|单实例|已存在|已添加/i.test(err.message)))
        ) {
          setAddOpen(false)
          void loadAll({ silent: true })
          toast.add({
            title: err.message?.trim() || "已添加，多账号请在现有卡片内切换",
            type: "warning",
          })
          return
        }
        const msg = err instanceof Error ? err.message : "添加模型源失败"
        toast.add({ title: msg, type: "error" })
      } finally {
        setAddBusyType("")
      }
    },
    [loadAll, onProvidersChanged, openEditDrawer, providers, syncCatalogs, triggerHighlightAndScroll]
  )

  const handleQuickConnected = React.useCallback(
    async (result: QuickConnectResult) => {
      const createdProviders = result.created.map((item) => item.provider)
      if (createdProviders.length === 0) return

      const prevSnapshot = providersRef.current
      const existingIds = new Set(prevSnapshot.map((item) => item.id))
      const newlyCreatedIds = createdProviders
        .map((item) => item.id)
        .filter((id) => !existingIds.has(id))

      setProviders((prev) => {
        const nextMap = new Map(prev.map((item) => [item.id, item]))
        for (const created of createdProviders) {
          nextMap.set(created.id, created)
        }
        const prevIds = new Set(prev.map((item) => item.id))
        const appended = createdProviders.filter((item) => !prevIds.has(item.id))
        return [...prev.map((item) => nextMap.get(item.id)!), ...appended]
      })
      if (newlyCreatedIds.length > 0) {
        setOrderSnapshotIds((prev) => prependProviderIdsToSnapshot(prev, newlyCreatedIds))
      }

      setTestFeedbackById((prev) => {
        const next = { ...prev }
        for (const item of result.created) {
          if (typeof item.syncedModelCount === "number" && item.syncedModelCount > 0) {
            next[item.provider.id] = {
              ok: true,
              message: `已接入 · 发现 ${item.syncedModelCount} 个可用模型`,
              discoveredCount: item.syncedModelCount,
            }
          }
        }
        return next
      })

      onProvidersChanged?.()
      await syncCatalogs(true)
      triggerHighlightAndScroll(createdProviders.map((item) => item.id))

      if (result.failed.length > 0) {
        const failSummary = result.failed.map((f) => `${f.label}(${f.error})`).join("；")
        toast.add({
          title: `已接入 ${result.created.length} 个运行时，${result.failed.length} 个失败：${failSummary}`,
          type: "warning",
        })
        if (result.created.length === 1 && result.created[0].refreshError) {
          openEditDrawer(result.created[0].provider, "connection", {
            tone: "error",
            text: `模型源已创建，但同步模型失败：${result.created[0].refreshError}。请核对 API Key 或接口地址后重试。`,
          })
        }
        return
      }

      if (result.created.length === 1) {
        const only = result.created[0]
        if (only.refreshError) {
          openEditDrawer(only.provider, "connection", {
            tone: "error",
            text: `模型源已创建，但同步模型失败：${only.refreshError}。请核对 API Key 或接口地址后重试。`,
          })
          return
        }
        if (typeof only.syncedModelCount === "number" && only.syncedModelCount > 0) {
          toast.add({
            title: `已接入「${only.provider.displayName}」，发现 ${only.syncedModelCount} 个模型`,
            type: "success",
          })
        } else {
          toast.add({ title: `已接入「${only.provider.displayName}」`, type: "success" })
        }
        return
      }

      const refreshFailed = result.created.filter((item) => item.refreshError)
      if (refreshFailed.length > 0) {
        toast.add({
          title: `已接入 ${result.created.length} 个运行时；${refreshFailed.map((i) => i.provider.displayName).join("、")} 同步模型失败，可在卡片重试。`,
          type: "warning",
        })
        return
      }

      toast.add({
        title: `已一次接入 ${result.created.length} 个运行时（${createdProviders.map((p) => p.displayName).join("、")}）`,
        type: "success",
      })
    },
    [onProvidersChanged, openEditDrawer, syncCatalogs, triggerHighlightAndScroll]
  )

  // ===== CLI 运行时集中管理回调 =====
  const handleCheckAllRuntimes = React.useCallback(async () => {
    setCheckingAllRuntimes(true)
    try {
      const res = await platformApi.listRuntimes(true)
      setRuntimes(res.runtimes || [])
      setRuntimeLastCheckedAt(new Date().toLocaleTimeString())
    } catch (err) {
      const msg = err instanceof Error ? err.message : "检查 CLI 更新失败"
      toast.add({ title: msg, type: "error" })
    } finally {
      setCheckingAllRuntimes(false)
    }
  }, [])

  const handleCheckSingleRuntime = React.useCallback(async (runtimeId: string) => {
    setRuntimeBusyIds((prev) => ({ ...prev, [runtimeId]: true }))
    setRuntimeErrorsById((prev) => {
      const next = { ...prev }
      delete next[runtimeId]
      return next
    })
    try {
      const res = await platformApi.getRuntime(runtimeId, true)
      if (res.runtime) {
        const updatedRt = res.runtime
        setRuntimes((prev) => prev.map((r) => (r.id === runtimeId ? updatedRt : r)))
      }
      setRuntimeLastCheckedAt(new Date().toLocaleTimeString())
    } catch (err) {
      const msg = err instanceof Error ? err.message : "检查更新失败"
      setRuntimeErrorsById((prev) => ({ ...prev, [runtimeId]: msg }))
    } finally {
      setRuntimeBusyIds((prev) => ({ ...prev, [runtimeId]: false }))
    }
  }, [])

  const runRuntimeMutation = React.useCallback(
    async (rt: RuntimeStatusInfo): Promise<boolean> => {
      setRuntimeBusyIds((prev) => ({ ...prev, [rt.id]: true }))
      setRuntimeErrorsById((prev) => {
        const next = { ...prev }
        delete next[rt.id]
        return next
      })
      try {
        const res = rt.installed
          ? await platformApi.updateRuntime(rt.id)
          : await platformApi.installRuntime(rt.id)
        if (res.runtime) {
          const updatedRt = res.runtime
          setRuntimes((prev) => prev.map((item) => (item.id === rt.id ? updatedRt : item)))
        }
        toast.add({
          title: rt.installed ? `${rt.label} 已升级至最新版本` : `${rt.label} 安装完成`,
          type: "success",
        })
        return true
      } catch (err) {
        const msg = err instanceof Error ? err.message : `${rt.label} 操作失败`
        setRuntimeErrorsById((prev) => ({ ...prev, [rt.id]: msg }))
        toast.add({ title: msg, type: "error" })
        return false
      } finally {
        setRuntimeBusyIds((prev) => ({ ...prev, [rt.id]: false }))
      }
    },
    []
  )

  const handleUpdateAllRuntimes = React.useCallback(async () => {
    const queue = runtimes.filter(hasRuntimeUpdate)
    if (queue.length === 0) return
    batchCancelRef.current = false
    for (let i = 0; i < queue.length; i += 1) {
      if (batchCancelRef.current) break
      const item = queue[i]
      setBatchProgress({
        currentIndex: i,
        total: queue.length,
        currentLabel: item.label,
        cancelling: false,
      })
      await runRuntimeMutation(item)
    }
    setBatchProgress(null)
    batchCancelRef.current = false
  }, [runRuntimeMutation, runtimes])

  const handleJumpProviderFromRuntime = React.useCallback(
    (providerId: string) => {
      const target = providers.find((p) => p.id === providerId)
      if (!target) return
      setRuntimeSheetOpen(false)
      triggerHighlightAndScroll(target.id)
      openEditDrawer(target, "connection")
    },
    [openEditDrawer, providers, triggerHighlightAndScroll]
  )

  // ===== 派生数据与筛选计算 =====
  const enabledCount = React.useMemo(
    () => providers.filter((p) => p.enabled).length,
    [providers]
  )

  const existingSingletonTypes = React.useMemo(() => {
    return new Set(providers.map((p) => p.type))
  }, [providers])

  const normQuery = searchQuery.trim().toLowerCase()

  const filteredProviders = React.useMemo(() => {
    const list = providers.filter((p) => {
      if (filterGroup === "cli" && !isCliProviderType(p.type)) return false
      if (filterGroup === "api" && isCliProviderType(p.type)) return false
      if (filterGroup === "enabled" && !p.enabled && !graceRetainedIds[p.id]) return false
      if (!normQuery) return true
      const preset = matchPresetForProvider(p)
      const haystack = [
        p.displayName,
        p.providerName,
        p.type,
        p.baseUrl,
        p.defaultModel,
        preset?.name,
        preset?.domain,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
      return haystack.includes(normQuery)
    })
    return orderProvidersBySnapshot(list, orderSnapshotIds)
  }, [filterGroup, graceRetainedIds, normQuery, orderSnapshotIds, providers])

  const isOrderDirty = React.useMemo(
    () => isProviderOrderDirty(filteredProviders, graceRetainedIds),
    [filteredProviders, graceRetainedIds]
  )

  const filteredDomesticPresets = React.useMemo(() => {
    if (!normQuery) return DOMESTIC_PRESETS
    return DOMESTIC_PRESETS.filter((preset) =>
      `${preset.name} ${preset.domain} ${preset.desc} ${preset.id} ${preset.badgeLabel}`
        .toLowerCase()
        .includes(normQuery)
    )
  }, [normQuery])

  const filteredRelayPresets = React.useMemo(() => {
    if (!normQuery) return RELAY_PRESETS
    return RELAY_PRESETS.filter((preset) =>
      `${preset.name} ${preset.domain} ${preset.desc} ${preset.id} ${preset.badgeLabel}`
        .toLowerCase()
        .includes(normQuery)
    )
  }, [normQuery])

  const hasSearchHitInPresets = Boolean(
    normQuery && (filteredDomesticPresets.length > 0 || filteredRelayPresets.length > 0)
  )
  const effectivePresetsCollapsed =
    providers.length === 0 || hasSearchHitInPresets ? false : presetsCollapsed

  const editingProvider = React.useMemo(
    () => providers.find((p) => p.id === editingProviderId) ?? null,
    [editingProviderId, providers]
  )

  const editingMatchedSources = React.useMemo(() => {
    if (!editingProvider) return []
    return matchExtensionSourcesForProvider(editingProvider, extSources)
  }, [editingProvider, extSources])

  const editingLinkedRuntime = React.useMemo(() => {
    if (!editingProvider) return null
    return runtimes.find((r) => r.id === editingProvider.type) ?? null
  }, [editingProvider, runtimes])

  const installedRuntimesCount = React.useMemo(
    () => runtimes.filter((r) => r.installed).length,
    [runtimes]
  )
  const totalRuntimesCount = runtimes.length || 5
  const updatableRuntimesCount = React.useMemo(
    () => runtimes.filter(hasRuntimeUpdate).length,
    [runtimes]
  )

  const togglePresetsCollapsed = React.useCallback(() => {
    setPresetsCollapsed((prev) => {
      const next = !prev
      writePresetsCollapsed(next)
      return next
    })
  }, [])

  const handleSearchQueryChange = React.useCallback((nextQuery: string) => {
    setSearchQuery(nextQuery)
    setOrderSnapshotIds(buildProviderOrderSnapshot(providersRef.current))
    setGraceRetainedIds({})
  }, [])

  const handleFilterGroupChange = React.useCallback((nextGroup: ProviderFilterGroup) => {
    setFilterGroup(nextGroup)
    setOrderSnapshotIds(buildProviderOrderSnapshot(providersRef.current))
    setGraceRetainedIds({})
  }, [])

  const handleReorderByStatus = React.useCallback(() => {
    setOrderSnapshotIds(buildProviderOrderSnapshot(providersRef.current))
    setGraceRetainedIds({})
  }, [])

  const resetFilters = React.useCallback(() => {
    setSearchQuery("")
    setFilterGroup("all")
    setOrderSnapshotIds(buildProviderOrderSnapshot(providersRef.current))
    setGraceRetainedIds({})
  }, [])

  async function refreshVoucherProvider(providerId: string) {
    onProvidersChanged?.()
    void syncCatalogs(true)
    const listRequest = ++providerListRequest.current
    try {
      const result = await platformApi.listProviders()
      if (listRequest === providerListRequest.current) {
        setLoadError("")
        const nextList = result.providers || []
        setProviders(nextList)
        setSearchQuery("")
        setFilterGroup("all")
        setGraceRetainedIds({})
        setOrderSnapshotIds((prev) =>
          prependProviderIdsToSnapshot(
            mergeSnapshotWithProviders(prev, nextList),
            [providerId]
          )
        )
      }
      setVoucherHighlightId(providerId)
    } catch {
      if (listRequest === providerListRequest.current) setLoadError(t("模型源列表刷新失败"))
    }
  }

  React.useEffect(() => {
    if (loading || !voucherHighlightId || !cardRefs.current[voucherHighlightId]) return
    const frameId = window.requestAnimationFrame(() => {
      triggerHighlightAndScroll(voucherHighlightId)
      setVoucherHighlightId(null)
    })
    return () => window.cancelAnimationFrame(frameId)
  }, [loading, filteredProviders, voucherHighlightId, triggerHighlightAndScroll])

  return (
    <div className="tonal-form flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      {/* 工具独立换行，避免窄屏时撑高标题栏。 */}
      <div className="shrink-0 bg-background/95 px-4 md:px-6 xl:inset-shadow-[0_-1px_0] xl:inset-shadow-border/60">
        <div className="mx-auto flex max-w-[1320px] flex-col xl:flex-row xl:gap-3">
          <header className="-mx-4 min-h-[52px] shrink-0 border-b border-border/60 px-4 py-2 md:-mx-6 md:px-6 xl:mx-0 xl:self-start xl:border-transparent xl:px-0">
            <div className="flex min-h-[35px] items-center gap-2.5">
              <h1 className="text-base font-semibold leading-[1.35] tracking-[-0.01em] text-foreground">模型服务</h1>
              <Badge
                variant="outline"
                className="h-5.5 gap-1.5 px-2.5 text-xs font-normal text-muted-foreground tabular-nums"
              >
                <span
                  className={cn(
                    "size-1.5 rounded-full",
                    enabledCount > 0 ? "bg-success" : "bg-muted-foreground/40"
                  )}
                />
                {isEnglish ? (
                  <span data-i18n-ignore="true">{enabledCount} enabled</span>
                ) : (
                  <span>{enabledCount} 已启用</span>
                )}
              </Badge>
            </div>
          </header>

          <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 py-2 xl:flex-1">
            {/* 搜索 */}
            <div className="relative w-full min-w-[180px] sm:w-52">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => handleSearchQueryChange(e.target.value)}
                placeholder="搜索名称、地址或中转站..."
                className="h-8 pl-8 pr-7 text-xs"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="清空搜索"
                  onClick={() => handleSearchQueryChange("")}
                  className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <XIcon className="size-3.5" />
                </button>
              )}
            </div>

            {/* 分组胶囊 */}
            <ToggleGroup
              variant="outline"
              size="sm"
              spacing={0}
              aria-label="筛选模型源类型"
              value={[filterGroup]}
              onValueChange={(nextValues) => {
                const next = nextValues[0] as ProviderFilterGroup | undefined
                if (next) handleFilterGroupChange(next)
              }}
            >
              {(
                [
                  { id: "all", label: "全部" },
                  { id: "cli", label: "Agent CLI" },
                  { id: "api", label: "中转与 API" },
                  { id: "enabled", label: "已启用" },
                ] as Array<{ id: ProviderFilterGroup; label: string }>
              ).map((tab) => (
                <ToggleGroupItem
                  key={tab.id}
                  value={tab.id}
                  className="whitespace-nowrap text-xs text-muted-foreground aria-pressed:text-foreground"
                >
                  {tab.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>

            {/* 刷新 */}
            <Button
              type="button"
              variant="secondary"
              size="icon-sm"
              aria-label="刷新模型源"
              disabled={refreshing}
              onClick={() => void loadAll({ silent: true })}
            >
              <RefreshCwIcon className={cn("size-3.5", refreshing && "animate-spin")} />
            </Button>

            {/* CLI 运行时抽屉入口（动态显示队列进度或更新提醒点） */}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setRuntimeSheetOpen(true)}
              className="gap-1.5 tabular-nums"
            >
              {batchProgress ? (
                <>
                  <Spinner className="size-3.5 text-primary" />
                  <span>
                    更新中 {batchProgress.currentIndex + 1}/{batchProgress.total}
                  </span>
                </>
              ) : (
                <>
                  <TerminalIcon className="size-3.5 text-muted-foreground" />
                  <span>CLI 运行时</span>
                  <span className="text-muted-foreground">
                    {installedRuntimesCount}/{totalRuntimesCount}
                  </span>
                  {updatableRuntimesCount > 0 && (
                    <span
                      title={`${updatableRuntimesCount} 个运行时有更新`}
                      className="size-2 rounded-full bg-warning"
                    />
                  )}
                </>
              )}
            </Button>

            {/* 添加模型源主按钮 */}
            <Button type="button" size="sm" onClick={() => setAddOpen(true)}>
              <PlusIcon className="size-3.5" />
              <span>添加模型源</span>
            </Button>
          </div>
        </div>
      </div>

      {/* 主内容滚动区域 */}
      <main className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
        <div className="mx-auto flex max-w-[1320px] flex-col gap-7">
          <VoucherRedeemCard onProviderChanged={(providerId) => void refreshVoucherProvider(providerId)} />
          {loadError && (
            <Alert variant="destructive">
              <AlertTitle>加载失败</AlertTitle>
              <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                <span>{loadError}</span>
                <Button type="button" size="xs" variant="secondary" onClick={() => void loadAll()}>
                  重试
                </Button>
              </AlertDescription>
            </Alert>
          )}

          {/* 区域 A：我的模型源 */}
          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="px-1 text-xs font-medium text-muted-foreground">我的模型源</h2>
                <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">
                  {filteredProviders.length}
                </span>
              </div>
              {isOrderDirty && (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  data-testid="providers-reorder-btn"
                  onClick={handleReorderByStatus}
                  className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                >
                  <ArrowUpDownIcon className="size-3" />
                  <span>按状态重排</span>
                </Button>
              )}
            </div>

            {loading ? (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                {[1, 2, 3, 4].map((idx) => (
                  <div
                    key={idx}
                    className="flex flex-col gap-2.5 rounded-lg bg-card p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <Skeleton className="size-7 rounded-md" />
                        <div className="space-y-1">
                          <Skeleton className="h-3.5 w-24" />
                          <Skeleton className="h-3 w-16" />
                        </div>
                      </div>
                      <Skeleton className="h-4.5 w-8 rounded-full" />
                    </div>
                    <div className="flex items-center justify-between pt-0.5">
                      <Skeleton className="h-3.5 w-28" />
                      <Skeleton className="h-5 w-12 rounded-md" />
                    </div>
                  </div>
                ))}
              </div>
            ) : providers.length === 0 ? (
              <Empty className="tonal-surface gap-1 rounded-xl border-0 px-6 py-8">
                <p className="text-sm font-medium text-foreground">暂未接入任何模型源</p>
                <p className="mt-1 max-w-md text-xs text-muted-foreground">
                  可从下方「推荐模型源」填 Key 即用，或点击右上角添加编码 Agent / 自定义接口。
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <Button type="button" size="sm" onClick={() => setAddOpen(true)}>
                    <PlusIcon className="size-3.5" />
                    <span>添加模型源</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setImportOpen(true)}
                  >
                    导入 Codex
                  </Button>
                </div>
              </Empty>
            ) : filteredProviders.length === 0 ? (
              <Empty className="tonal-surface gap-1 rounded-xl border-0 px-6 py-8">
                <p className="text-sm font-medium text-foreground">没有匹配当前筛选的模型源</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {hasSearchHitInPresets
                    ? "下方推荐列表中有匹配项，可直接填 Key 接入。"
                    : "尝试更换搜索关键词或切换筛选条件。"}
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={resetFilters}
                  className="mt-3"
                >
                  清空筛选
                </Button>
              </Empty>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                {filteredProviders.map((provider) => {
                  const matchedSources = matchExtensionSourcesForProvider(provider, extSources)
                  return (
                    <ProviderCard
                      key={provider.id}
                      provider={provider}
                      matchedSources={matchedSources}
                      usesCliDefaults={usesCliDefaults(provider.type)}
                      toggling={Boolean(togglingIds[provider.id])}
                      testing={Boolean(testingIds[provider.id])}
                      testFeedback={testFeedbackById[provider.id]}
                      highlighted={highlightedIds.includes(provider.id)}
                      toggleFeedback={Boolean(justToggledIds[provider.id])}
                      cardRef={(el) => {
                        cardRefs.current[provider.id] = el
                      }}
                      onSpeed={() => openEditDrawer(provider, "models")}
                      speedResult={speedResults.get(
                        JSON.stringify([provider.id, provider.updatedAt, provider.defaultModel || ""])
                      )}
                      onEdit={() => openEditDrawer(provider, "connection")}
                      onOpenExtensions={() => openEditDrawer(provider, "extensions")}
                      onToggleEnabled={(checked) => void handleToggleCardEnabled(provider, checked)}
                      onTestConnection={() => void handleCardTestConnection(provider)}
                      onRefreshModels={() => void handleCardRefreshModels(provider)}
                      onDelete={() => handleRequestDelete(provider)}
                    />
                  )
                })}
              </div>
            )}
          </section>

          {/* 区域 B：推荐模型源 · 填 Key 即用 */}
          <section className="flex flex-col gap-3">
            <Collapsible
              open={!effectivePresetsCollapsed}
              onOpenChange={() => togglePresetsCollapsed()}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-medium text-foreground">推荐模型源 · 填 Key 即用</h2>
                  <span className="text-xs text-muted-foreground">
                    预置接口地址与协议，填入 API Key 即可直接使用
                  </span>
                </div>
                {providers.length > 0 && !hasSearchHitInPresets && (
                  <CollapsibleTrigger
                    render={
                      <Button type="button" variant="ghost" size="xs" className="gap-1 text-muted-foreground" />
                    }
                  >
                    <span>{effectivePresetsCollapsed ? "展开推荐" : "收起推荐"}</span>
                    <ChevronDownIcon
                      className={cn(
                        "size-3.5 transition-transform duration-150",
                        !effectivePresetsCollapsed && "rotate-180"
                      )}
                    />
                  </CollapsibleTrigger>
                )}
              </div>

              <CollapsibleContent className="mt-4 flex flex-col gap-5">
                {filteredDomesticPresets.length === 0 && filteredRelayPresets.length === 0 ? (
                  <div className="rounded-xl tonal-surface px-4 py-6 text-center text-xs text-muted-foreground">
                    推荐目录中没有匹配「{searchQuery}」的站点，可点击右上角「添加模型源」手动配置自定义 OpenAI 接口。
                  </div>
                ) : (
                  <>
                    {/* 分组 1：官方直连（置顶） */}
                    {filteredDomesticPresets.length > 0 && (
                      <div className="flex flex-col gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-medium text-foreground">官方直连</span>
                          <span className="text-[11px] text-muted-foreground tabular-nums">
                            {filteredDomesticPresets.length}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                          {filteredDomesticPresets.map((preset) => (
                            <PresetProviderCard
                              key={preset.id}
                              preset={preset}
                              connectedProviders={findProvidersForPreset(preset, providers)}
                              onQuickEnable={(p) => setQuickConnectPreset(p)}
                              onManageProvider={(p) => openEditDrawer(p, "connection")}
                            />
                          ))}
                        </div>
                      </div>
                    )}

                    {/* 分组 2：第三方中转 */}
                    {filteredRelayPresets.length > 0 && (
                      <div className="flex flex-col gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-medium text-foreground">第三方中转</span>
                          <span className="text-[11px] text-muted-foreground tabular-nums">
                            {filteredRelayPresets.length}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                          {filteredRelayPresets.map((preset) => (
                            <PresetProviderCard
                              key={preset.id}
                              preset={preset}
                              connectedProviders={findProvidersForPreset(preset, providers)}
                              onQuickEnable={(p) => setQuickConnectPreset(p)}
                              onManageProvider={(p) => openEditDrawer(p, "connection")}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </CollapsibleContent>
            </Collapsible>
          </section>
        </div>
      </main>

      {/* 极简「填 Key 启用」弹窗 */}
      <QuickConnectPresetDialog
        preset={quickConnectPreset}
        providers={providers}
        open={Boolean(quickConnectPreset)}
        onOpenChange={(next) => {
          if (!next) setQuickConnectPreset(null)
        }}
        onConnected={(res) => void handleQuickConnected(res)}
        onSavedWithRuntimeWarning={async () => {
          toast.add({
            title: "模型源已创建，部分模型列表未自动返回，可在编辑抽屉补充模型。",
            type: "info",
          })
        }}
      />

      {/* 720px 右侧编辑抽屉（含连接、模型、收编的扩展与高级/用量） */}
      <ProviderEditSheet
        key={editingProvider?.id}
        onSpeedResult={(r) => {
          if (r.model !== (editingProvider?.defaultModel || "")) return
          setSpeedResults((prev) => {
            const next = new Map(prev)
            next.set(JSON.stringify([r.providerId, editingProvider?.updatedAt, r.model]), r)
            if (next.size > 256) next.delete(next.keys().next().value!)
            return next
          })
        }}
        open={Boolean(editingProvider)}
        provider={editingProvider}
        initialTab={drawerInitialTab}
        initialBanner={drawerInitialBanner}
        matchedSources={editingMatchedSources}
        linkedRuntime={editingLinkedRuntime}
        runtimesLoading={runtimesLoading}
        usage={usage}
        usageAll={usageAll}
        summaryCatalogs={summaryCatalogs}
        allProviders={providers}
        togglingEnabled={Boolean(editingProvider && togglingIds[editingProvider.id])}
        onClose={handleCloseDrawer}
        onOpenRuntimes={() => {
          handleCloseDrawer()
          setRuntimeSheetOpen(true)
        }}
        onProviderUpdated={(updated) => {
          setProviders((prev) => prev.map((item) => (item.id === updated.id ? updated : item)))
          onProvidersChanged?.()
          void syncCatalogs(true)
        }}
        onToggleEnabled={handleToggleCardEnabled}
        onRequestDelete={handleRequestDelete}
      />

      {/* CLI 运行时抽屉（关闭不中断正在运行的 batchProgress） */}
      <Sheet open={runtimeSheetOpen} onOpenChange={setRuntimeSheetOpen}>
        <SheetContent
          side="right"
          showCloseButton={false}
          className="flex w-[min(680px,94vw)] flex-col gap-0 tonal-form border-0 p-0 sm:max-w-[680px]"
        >
          <div className="flex shrink-0 items-center justify-between border-b border-border/70 bg-muted/20 px-5 py-3">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <TerminalIcon className="size-3.5" />
              <span>CLI 运行时管理（关闭面板不会中断后台更新队列）</span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="关闭运行时管理"
              onClick={() => setRuntimeSheetOpen(false)}
            >
              <XIcon className="size-4" />
            </Button>
          </div>
          <CliRuntimeCenter
            runtimes={runtimes}
            providers={providers}
            loading={runtimesLoading}
            checkingAll={checkingAllRuntimes}
            lastCheckedAt={runtimeLastCheckedAt}
            busyIds={runtimeBusyIds}
            errorsById={runtimeErrorsById}
            batchProgress={batchProgress}
            onCheckAll={() => void handleCheckAllRuntimes()}
            onCheckSingle={(id) => void handleCheckSingleRuntime(id)}
            onInstallOrUpdate={(rt) => void runRuntimeMutation(rt)}
            onUpdateAll={() => void handleUpdateAllRuntimes()}
            onCancelBatch={() => {
              batchCancelRef.current = true
              setBatchProgress((prev) => (prev ? { ...prev, cancelling: true } : null))
            }}
            onJumpProvider={handleJumpProviderFromRuntime}
          />
        </SheetContent>
      </Sheet>

      {/* 添加模型源 / Agent 弹窗 */}
      <AddProviderDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        onSelectType={(type) => void handleAddProviderType(type)}
        busyType={addBusyType}
        existingTypes={existingSingletonTypes}
      />

      {/* Codex 本机配置导入弹窗 */}
      <CodexImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={async (importedProvider) => {
          await loadAll({
            silent: true,
            ...(importedProvider?.id ? { prependIds: [importedProvider.id] } : {}),
          })
          onProvidersChanged?.()
          if (importedProvider?.id) {
            triggerHighlightAndScroll(importedProvider.id)
          }
        }}
      />

      {/* 删除两段式确认弹窗 */}
      <ConfirmAlertDialog
        open={deleteStep !== "idle" && Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !deleteBusy) {
            setDeleteStep("idle")
            setDeleteTarget(null)
            setDeleteMessage("")
          }
        }}
        title={deleteStep === "force" ? "强制删除模型源？" : "确认删除模型源？"}
        description={
          deleteStep === "force"
            ? `${deleteMessage || "该模型源正被会话或路由引用。"} 确认仍要强制删除「${deleteTarget?.displayName || ""}」吗？`
            : `将移除「${deleteTarget?.displayName || ""}」及其模型与鉴权配置，此操作无法撤销。`
        }
        confirmLabel={deleteStep === "force" ? "强制删除" : "确认删除"}
        destructive
        pending={deleteBusy}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  )
}
