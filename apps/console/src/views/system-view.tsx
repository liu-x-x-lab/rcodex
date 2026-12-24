import { NetworkProxyPanel } from "@/components/network-proxy-panel"
import { copyTextToClipboard } from "@/lib/clipboard-files"
import { Card } from "@/components/ui/card"
import { ItemSeparator } from "@/components/ui/item"
import { AgentResourceMonitorCard } from "@/components/agent-resource-monitor-card"
import * as React from "react"
import {
  ActivityIcon,
  NetworkIcon,
  CheckIcon,
  CopyIcon,
  DatabaseIcon,
  HardDriveIcon,
  InfoIcon,
  DownloadIcon,
  Link2Icon,
  Maximize2Icon,
  QrCodeIcon,
  RefreshCwIcon,
  SaveIcon,
  ServerIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
} from "lucide-react"
import { TelemetrySettingsCard } from "@/components/telemetry-settings-card"
import { AccountProfileCard } from "@/components/account-profile-card"
import { RemoteNodesPanel } from "@/components/remote-nodes-panel"
import { useRemoteNodes } from "@/components/remote-nodes-state"
import {
  ModelPickerPopover,
  useModelCatalog,
  type ModelPickerValue,
} from "@/components/model-picker-popover"
import { SystemComponentsPanel } from "@/components/system-components-panel"
import { SystemAboutPanel } from "@/components/system-about-panel"
import { SystemBoardsPanel } from "@/components/system-extras-panels"
import { StorageManagementCard } from "@/components/storage-management-card"
import { SystemSecurityPanel } from "@/components/system-security-panel"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import {
  gatewayApi,
  safeSvgToDataUrl,
  type BotGroupGlobalSettings,
} from "@/lib/gateway-api"
import {
  deriveGatewayUpdatePresentation,
  refreshGatewayUpdateState,
  useGatewayUpdateState,
} from "@/lib/gateway-update-state"
import {
  platformApi,
  type ConnectionSnapshot,
  type ConsoleOverview,
  type RelaySnapshot,
  type ServerHealthSnapshot,
  type SystemRuntimeSettings,
} from "@/lib/platform-api"
import { fetchProviderList, useProviderList } from "@/lib/provider-catalog-store"

type SystemSection = "resources" | "storage" | "overview" | "runtime" | "about" | "security" | "components" | "connection" | "nodes" | "proxy"

const ACP_CONCURRENCY_PRESETS = [8, 16, 24, 32] as const
const BOTGROUP_DEFAULT_PER_BOT_CONCURRENCY = 3
const BOTGROUP_DEFAULT_GLOBAL_CONCURRENCY = 4
const BOTGROUP_MIN_PER_BOT_CONCURRENCY = 1
const BOTGROUP_MAX_PER_BOT_CONCURRENCY = 16
const BOTGROUP_MIN_GLOBAL_CONCURRENCY = 1
const BOTGROUP_MAX_GLOBAL_CONCURRENCY = 32
const BOTGROUP_CONCURRENCY_PRESETS = [1, 3, 4, 8] as const

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "0 B"
  const units = ["B", "KB", "MB", "GB", "TB"]
  let val = bytes
  let i = 0
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024
    i++
  }
  return `${val.toFixed(val >= 10 ? 1 : 2)} ${units[i]}`
}

function formatUptime(seconds?: number): string {
  if (!seconds || seconds <= 0) return "0m"
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const mins = Math.floor((seconds % 3600) / 60)
  if (days > 0) return `${days}天 ${hours}小时`
  if (hours > 0) return `${hours}小时 ${mins}分`
  return `${mins}分钟`
}

function formatTokens(n?: number): string {
  if (!n || n <= 0) return "0"
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return String(n)
}

export function SystemView({
  onLogout,
  openNodesRequest = 0,
  openAccountRequest = 0,
}: {
  onLogout?: () => void
  openNodesRequest?: number
  openAccountRequest?: number
}) {
  const { isEnglish, t } = useI18n()
  const [sectionSelection, setSectionSelection] = React.useState<{
    section: SystemSection
    nodesRequest: number
    accountRequest: number
  }>(() => ({
    section:
      window.location.hash === "#system/nodes"
        ? "nodes"
        : window.location.hash === "#system/components"
          ? "components"
          : window.location.hash === "#system/runtime" ? "runtime"
          : window.location.hash === "#system/about" ? "about"
          : window.location.hash === "#system/resources" ? "resources"
          : window.location.hash === "#system/security" ? "security"
          : window.location.hash === "#system/proxy" ? "proxy"
          : window.location.hash === "#system/storage" ? "storage" : "overview",
    nodesRequest: openNodesRequest,
    accountRequest: openAccountRequest,
  }))
  const section =
    sectionSelection.nodesRequest !== openNodesRequest
      ? "nodes"
      : sectionSelection.accountRequest !== openAccountRequest
        ? "overview"
        : sectionSelection.section
  React.useEffect(() => {
    // 从已打开的系统页跳转时组件不会重新挂载。
    const onHash = () => {
      if (window.location.hash === "#system/runtime") {
        setSectionSelection({ section: "runtime", nodesRequest: openNodesRequest, accountRequest: openAccountRequest })
      } else if (window.location.hash === "#system/about") {
        setSectionSelection({ section: "about", nodesRequest: openNodesRequest, accountRequest: openAccountRequest })
      } else if (window.location.hash === "#system/security") {
        setSectionSelection({ section: "security", nodesRequest: openNodesRequest, accountRequest: openAccountRequest })
      } else if (window.location.hash === "#system/resources") {
        setSectionSelection({ section: "resources", nodesRequest: openNodesRequest, accountRequest: openAccountRequest })
      } else if (window.location.hash === "#system/proxy") {
        setSectionSelection({ section: "proxy", nodesRequest: openNodesRequest, accountRequest: openAccountRequest })
      } else if (window.location.hash === "#system/storage") {
        setSectionSelection({ section: "storage", nodesRequest: openNodesRequest, accountRequest: openAccountRequest })
      } else if (window.location.hash === "#system") {
        setSectionSelection((prev) => (prev.section === "proxy" || prev.section === "runtime" || prev.section === "about" || prev.section === "security" || prev.section === "storage" || prev.section === "resources") ? { ...prev, section: "overview" } : prev)
      }
    }
    window.addEventListener("hashchange", onHash)
    return () => window.removeEventListener("hashchange", onHash)
  }, [openNodesRequest, openAccountRequest])
  const showingNodes = section === "nodes"
  const { refresh: refreshNodes } = useRemoteNodes()
  const profileCard = React.useRef<HTMLDivElement>(null)
  const [overview, setOverview] = React.useState<ConsoleOverview | null>(null)
  const [health, setHealth] = React.useState<ServerHealthSnapshot | null>(null)
  const [connection, setConnection] = React.useState<ConnectionSnapshot | null>(null)
  const [relay, setRelay] = React.useState<RelaySnapshot | null>(null)
  const modelCatalog = useModelCatalog()
  const providers = useProviderList()
  const [autoRouteVal, setAutoRouteVal] = React.useState<ModelPickerValue>({
    provider: "",
    providerConfigId: "",
    model: "",
  })
  const [savingAutoRoute, setSavingAutoRoute] = React.useState(false)
  const [botGroupSettings, setBotGroupSettings] = React.useState<BotGroupGlobalSettings>({
    maxPerBotConcurrency: BOTGROUP_DEFAULT_PER_BOT_CONCURRENCY,
    maxGlobalConcurrency: BOTGROUP_DEFAULT_GLOBAL_CONCURRENCY,
  })
  const [perBotConcurrencyInput, setPerBotConcurrencyInput] = React.useState(
    String(BOTGROUP_DEFAULT_PER_BOT_CONCURRENCY)
  )
  const [globalConcurrencyInput, setGlobalConcurrencyInput] = React.useState(
    String(BOTGROUP_DEFAULT_GLOBAL_CONCURRENCY)
  )
  const [savingBotGroupConcurrency, setSavingBotGroupConcurrency] = React.useState(false)
  const [runtimeSettings, setRuntimeSettings] = React.useState<SystemRuntimeSettings>({
    acpMaxProcesses: 16,
    defaultAcpMaxProcesses: 16,
    minAcpMaxProcesses: 4,
    maxAcpMaxProcesses: 64,
    source: "default",
  })
  // 草稿独立于服务器快照，刷新及保存另一项时都保留未提交的输入。
  const runtimeReadVersion = React.useRef(0)
  const [acpDraft, setAcpDraft] = React.useState<string | null>(null)
  const [hopsDraft, setHopsDraft] = React.useState<string | null>(null)
  const [savingHops, setSavingHops] = React.useState(false)
  const hopsHintId = React.useId()
  const acpMaxInput = acpDraft ?? String(runtimeSettings.acpMaxProcesses)
  const [savingRuntimeSettings, setSavingRuntimeSettings] = React.useState(false)
  const [loading, setLoading] = React.useState(true)
  const [copiedKey, setCopiedKey] = React.useState("")
  const [qrPreviewOpen, setQrPreviewOpen] = React.useState(false)
  const [refreshSignal, setRefreshSignal] = React.useState(0)
  const gatewayUpdateState = useGatewayUpdateState()
  const hasGatewayUpdate = React.useMemo(
    () =>
      deriveGatewayUpdatePresentation({
        diagnostics: gatewayUpdateState.diagnostics,
        runtimeStatus: gatewayUpdateState.runtimeStatus,
        fallbackVersion: connection?.gateway?.version,
        checkError: gatewayUpdateState.checkError,
      }).hasUpdateIndicator,
    [
      gatewayUpdateState.diagnostics,
      gatewayUpdateState.runtimeStatus,
      gatewayUpdateState.checkError,
      connection?.gateway?.version,
    ]
  )

  const loadAll = React.useCallback(async () => {
    const readVersion = ++runtimeReadVersion.current
    setRefreshSignal((n) => n + 1)
    setLoading(true)
    void refreshGatewayUpdateState({ silent: true })
    try {
      const [ov, sh, conn, rl, providerList, bgSettingsResp, rtSettingsResp] =
        await Promise.all([
          platformApi.getOverview().catch(() => null),
          platformApi.getServerHealth().catch(() => null),
          platformApi.getConnection().catch(() => null),
          platformApi.getRelay().catch(() => null),
          fetchProviderList(true).catch(() => []),
          gatewayApi.getBotGroupSettings().catch(() => null),
          platformApi.getSystemRuntimeSettings().catch(() => null),
        ])
      setOverview(ov)
      setHealth(sh)
      setConnection(conn)
      setRelay(rl)
      if (bgSettingsResp?.settings) {
        const nextSettings = bgSettingsResp.settings
        setBotGroupSettings(nextSettings)
        setPerBotConcurrencyInput(
          String(nextSettings.maxPerBotConcurrency ?? BOTGROUP_DEFAULT_PER_BOT_CONCURRENCY)
        )
        setGlobalConcurrencyInput(
          String(nextSettings.maxGlobalConcurrency ?? BOTGROUP_DEFAULT_GLOBAL_CONCURRENCY)
        )
      }
      if (rtSettingsResp && readVersion === runtimeReadVersion.current) {
        setRuntimeSettings(rtSettingsResp)
      }
      const savedProviderId = bgSettingsResp?.settings?.autoRouteProviderConfigId || ""
      const savedProvider = providerList.find((p) => p.id === savedProviderId)
      setAutoRouteVal({
        provider: savedProvider?.sessionProvider || savedProvider?.type || "",
        providerConfigId: savedProviderId,
        model: bgSettingsResp?.settings?.autoRouteModel || "",
        reasoningEffort: bgSettingsResp?.settings?.autoRouteReasoningEffort || "",
      })
    } catch (err) {
      toast.add({
        title: "加载系统信息失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setLoading(false)
    }
  }, [])

  async function handleSaveAutoRoute() {
    if (savingAutoRoute) return
    setSavingAutoRoute(true)
    try {
      const resp = await gatewayApi.updateBotGroupSettings({
        autoRouteProviderConfigId: autoRouteVal.providerConfigId || null,
        autoRouteModel: autoRouteVal.providerConfigId ? autoRouteVal.model.trim() || null : null,
        autoRouteReasoningEffort: autoRouteVal.providerConfigId ? autoRouteVal.reasoningEffort || null : null,
      })
      const nextProviderId = resp.settings.autoRouteProviderConfigId || ""
      const nextProvider = providers.find((p) => p.id === nextProviderId)
      setAutoRouteVal({
        provider: nextProvider?.sessionProvider || nextProvider?.type || "",
        providerConfigId: nextProviderId,
        model: resp.settings.autoRouteModel || "",
        reasoningEffort: resp.settings.autoRouteReasoningEffort || "",
      })
      setBotGroupSettings(resp.settings)
      setPerBotConcurrencyInput(
        String(resp.settings.maxPerBotConcurrency ?? BOTGROUP_DEFAULT_PER_BOT_CONCURRENCY)
      )
      setGlobalConcurrencyInput(
        String(resp.settings.maxGlobalConcurrency ?? BOTGROUP_DEFAULT_GLOBAL_CONCURRENCY)
      )
      toast.add({ title: "群聊智能认领模型已保存", type: "success" })
    } catch (err) {
      toast.add({
        title: "保存失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setSavingAutoRoute(false)
    }
  }

  function editAcp(value: string) {
    setAcpDraft(value === String(runtimeSettings.acpMaxProcesses) ? null : value)
  }

  const minAcp = runtimeSettings.minAcpMaxProcesses || 4
  const maxAcp = runtimeSettings.maxAcpMaxProcesses || 64
  const parsedAcpMax = /^\d+$/.test(acpMaxInput.trim())
    ? Number.parseInt(acpMaxInput.trim(), 10)
    : Number.NaN
  const acpMaxValid =
    Number.isInteger(parsedAcpMax) && parsedAcpMax >= minAcp && parsedAcpMax <= maxAcp
  const acpMaxDirty = acpMaxValid && parsedAcpMax !== runtimeSettings.acpMaxProcesses

  const {
    deployVerificationMaxHops: currentHops,
    minDeployVerificationMaxHops: minHops,
    maxDeployVerificationMaxHops: maxHops,
    defaultDeployVerificationMaxHops: defaultHops,
  } = runtimeSettings
  const supportsHops = [currentHops, minHops, maxHops, defaultHops].every(Number.isInteger)
  const hopsInput = hopsDraft ?? String(currentHops ?? "")
  const parsedHops = /^\d+$/.test(hopsInput) ? Number(hopsInput) : NaN
  const hopsValid = minHops != null && maxHops != null && parsedHops >= minHops && parsedHops <= maxHops
  const hopsDirty = hopsValid && parsedHops !== currentHops

  const parsedPerBotConcurrency = /^\d+$/.test(perBotConcurrencyInput.trim())
    ? Number.parseInt(perBotConcurrencyInput.trim(), 10)
    : Number.NaN
  const parsedGlobalConcurrency = /^\d+$/.test(globalConcurrencyInput.trim())
    ? Number.parseInt(globalConcurrencyInput.trim(), 10)
    : Number.NaN
  const perBotConcurrencyValid = Number.isInteger(parsedPerBotConcurrency)
    && parsedPerBotConcurrency >= BOTGROUP_MIN_PER_BOT_CONCURRENCY
    && parsedPerBotConcurrency <= BOTGROUP_MAX_PER_BOT_CONCURRENCY
  const globalConcurrencyValid = Number.isInteger(parsedGlobalConcurrency)
    && parsedGlobalConcurrency >= BOTGROUP_MIN_GLOBAL_CONCURRENCY
    && parsedGlobalConcurrency <= BOTGROUP_MAX_GLOBAL_CONCURRENCY
  const currentPerBotConcurrency = botGroupSettings.maxPerBotConcurrency
    ?? BOTGROUP_DEFAULT_PER_BOT_CONCURRENCY
  const currentGlobalConcurrency = botGroupSettings.maxGlobalConcurrency
    ?? BOTGROUP_DEFAULT_GLOBAL_CONCURRENCY
  const botGroupConcurrencyDirty = perBotConcurrencyValid
    && globalConcurrencyValid
    && (
      parsedPerBotConcurrency !== currentPerBotConcurrency
      || parsedGlobalConcurrency !== currentGlobalConcurrency
    )

  async function handleSaveRuntimeSettings() {
    if (savingRuntimeSettings || !acpMaxValid) return
    setSavingRuntimeSettings(true)
    try {
      const res = await platformApi.updateSystemRuntimeSettings({ acpMaxProcesses: parsedAcpMax })
      if (!res.ok || res.acpMaxProcesses !== parsedAcpMax) {
        throw new Error(t("未确认配置已生效，请刷新后重试。"))
      }
      // 两个 PUT 都会返回完整快照，只接受本次修改的字段并丢弃更早的 GET。
      runtimeReadVersion.current++
      setRuntimeSettings((prev) => ({ ...prev, acpMaxProcesses: res.acpMaxProcesses }))
      setAcpDraft(null)
      toast.add({
        title: `CLI 并发上限已更新为 ${res.acpMaxProcesses} 路`,
        type: "success",
      })
    } catch (err) {
      toast.add({
        title: "保存 CLI 并发上限失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setSavingRuntimeSettings(false)
    }
  }

  async function handleSaveHops() {
    if (!supportsHops || savingHops || !hopsDirty) return
    setSavingHops(true)
    try {
      const res = await platformApi.updateSystemRuntimeSettings({ deployVerificationMaxHops: parsedHops })
      if (!res.ok || res.deployVerificationMaxHops !== parsedHops) {
        throw new Error(t("未确认配置已生效，请刷新后重试。"))
      }
      runtimeReadVersion.current++
      setRuntimeSettings((prev) => ({ ...prev, deployVerificationMaxHops: parsedHops }))
      setHopsDraft(null)
      toast.add({ title: t(`部署验收接力步数上限已更新为 ${parsedHops} 步`), type: "success" })
    } catch (err) {
      toast.add({
        title: t("保存部署验收接力步数上限失败"),
        description: err instanceof Error ? err.message : t("请稍后重试"),
        type: "error",
      })
    } finally {
      setSavingHops(false)
    }
  }

  async function handleSaveBotGroupConcurrency() {
    if (savingBotGroupConcurrency || !botGroupConcurrencyDirty) return
    setSavingBotGroupConcurrency(true)
    try {
      const resp = await gatewayApi.updateBotGroupSettings({
        maxPerBotConcurrency: parsedPerBotConcurrency,
        maxGlobalConcurrency: parsedGlobalConcurrency,
      })
      setBotGroupSettings(resp.settings)
      setPerBotConcurrencyInput(
        String(resp.settings.maxPerBotConcurrency ?? BOTGROUP_DEFAULT_PER_BOT_CONCURRENCY)
      )
      setGlobalConcurrencyInput(
        String(resp.settings.maxGlobalConcurrency ?? BOTGROUP_DEFAULT_GLOBAL_CONCURRENCY)
      )
      toast.add({ title: "群聊并发配置已保存并立即生效", type: "success" })
    } catch (err) {
      toast.add({
        title: "保存群聊并发配置失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setSavingBotGroupConcurrency(false)
    }
  }

  React.useEffect(() => {
    if (!showingNodes) void loadAll()
  }, [loadAll, showingNodes])

  async function copyValue(key: string, text?: string) {
    if (!text) return
    try {
      await copyTextToClipboard(text)
      setCopiedKey(key)
      toast.add({ title: "已复制到剪贴板", type: "success" })
      window.setTimeout(() => setCopiedKey(""), 1800)
    } catch {
      toast.add({ title: "复制失败", type: "error" })
    }
  }

  const navGroups: Array<{
    label: string
    items: Array<{
      id: SystemSection
      label: string
      icon: React.ComponentType<{ className?: string }>
    }>
  }> = [
    {
      label: "常规与运维",
      items: [
        { id: "overview", label: "运行概览", icon: ActivityIcon },
        { id: "resources", label: "智能体资源监控", icon: ServerIcon },
        { id: "storage", label: "存储管理", icon: HardDriveIcon },
        { id: "runtime", label: "运行参数", icon: SlidersHorizontalIcon },
      ],
    },
    {
      label: "安全与组件",
      items: [
        { id: "security", label: "安全与权限", icon: ShieldCheckIcon },
        { id: "components", label: "系统组件", icon: DatabaseIcon },
      ],
    },
    {
      label: "连接与设备",
      items: [
        { id: "connection", label: "连接与终端", icon: QrCodeIcon },
        { id: "proxy", label: t("网络代理"), icon: NetworkIcon },
        { id: "nodes", label: "远程主机", icon: ServerIcon },
      ],
    },
  ]

  return (
    <div className="flex h-full min-h-0 min-w-0 overflow-hidden">
      {/* 左侧 3 大业务分组导航 */}
      <aside className="flex w-36 shrink-0 flex-col border-r border-border/60 bg-sidebar/40 sm:w-60">
        <div className="flex h-[52px] border-b border-border/60 shrink-0 items-center justify-between px-2 sm:px-3">
          <div className="flex items-center gap-1.5">
            <SidebarTrigger className="-ml-1 md:hidden" />
            <h1 className="text-base font-semibold leading-[1.35] tracking-[-0.01em] text-foreground">系统管理</h1>
          </div>
          <Button size="icon-sm" variant="ghost" onClick={showingNodes ? refreshNodes : loadAll} aria-label="刷新">
            <RefreshCwIcon />
          </Button>
        </div>

        <ScrollArea className="min-h-0 flex-1 px-2 py-1">
          <div className="flex flex-col gap-4 pb-4">
            {navGroups.map((group) => (
              <div key={group.label} className="flex flex-col gap-0.5">
                <div className="px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                  {group.label}
                </div>
                {group.items.map((item) => {
                  const Icon = item.icon
                  const active = section === item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setSectionSelection({
                          section: item.id,
                          nodesRequest: openNodesRequest,
                          accountRequest: openAccountRequest,
                        })
                        const linked = ["runtime", "about", "security", "resources", "nodes", "storage", "proxy"]
                        if (linked.includes(item.id) || linked.includes(section)) {
                          window.history.replaceState(null, "", linked.includes(item.id) ? `#system/${item.id}` : "#system")
                        }
                      }}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-sm transition-colors",
                        active
                          ? "bg-accent font-medium text-accent-foreground"
                          : "text-foreground/85 hover:bg-accent/55"
                      )}
                    >
                      <Icon className="size-4 text-muted-foreground" />
                      <span className="flex-1 text-left">{item.label}</span>
                    </button>
                  )
                })}
              </div>
            ))}
            <div className="flex flex-col gap-0.5 border-t border-border/50 pt-2.5">
              <button
                type="button"
                onClick={() => {
                  setSectionSelection({
                    section: "about",
                    nodesRequest: openNodesRequest,
                    accountRequest: openAccountRequest,
                  })
                  window.history.replaceState(null, "", "#system/about")
                }}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-sm transition-colors",
                  section === "about"
                    ? "bg-accent font-medium text-accent-foreground"
                    : "text-foreground/85 hover:bg-accent/55"
                )}
              >
                <InfoIcon className="size-4 text-muted-foreground" />
                <span className="flex-1 text-left">关于</span>
                {hasGatewayUpdate && (
                  <span
                    aria-label="有可用更新"
                    className="size-1.5 shrink-0 rounded-full bg-warning"
                  />
                )}
              </button>
            </div>
          </div>
        </ScrollArea>
      </aside>

      {/* 右侧内容区 */}
      <section className="tonal-form flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <ScrollArea key={section} className="min-h-0 flex-1 px-3 py-6 sm:px-6">
          {section === "about" ? (
            <SystemAboutPanel fallbackVersion={connection?.gateway?.version} />
          ) : section === "proxy" ? <NetworkProxyPanel /> : section === "nodes" ? (
            <RemoteNodesPanel />
          ) : section === "resources" ? (
            <AgentResourceMonitorCard />
          ) : section === "storage" ? (
            <StorageManagementCard />
          ) : section === "security" ? (
            <SystemSecurityPanel refreshSignal={refreshSignal} />
          ) : section === "components" ? (
            <div className="mx-auto flex max-w-4xl flex-col gap-6 pb-8">
              <SystemComponentsPanel refreshSignal={refreshSignal} />
            </div>
          ) : loading ? (
            <div className="mx-auto flex max-w-4xl flex-col gap-4">
              <Skeleton className="h-24 w-full rounded-xl" />
              <Skeleton className="h-44 w-full rounded-xl" />
            </div>
          ) : section === "overview" ? (
            <div className="mx-auto flex max-w-4xl flex-col gap-6 pb-8">
              <div ref={profileCard} tabIndex={-1} className="rounded-xl focus-visible:ring-2 focus-visible:ring-ring">
                <AccountProfileCard onLogout={onLogout} />
              </div>
              <TelemetrySettingsCard editAccount={() => {
                profileCard.current?.focus({ preventScroll: true })
                profileCard.current?.scrollIntoView({ block: "center" })
              }} />

              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <h2 className="px-1 text-xs font-semibold text-muted-foreground">运行概览</h2>
                  {health?.status && (
                    <Badge variant={health.degraded ? "destructive" : "secondary"}>
                      {health.degraded ? "性能降级" : "运行健康"}
                    </Badge>
                  )}
                </div>

                {/* 会话与用量概览 */}
                <Card className="gap-4 px-4">
                  <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                  <div className="flex flex-col gap-1 min-w-0 break-words">
                    <span className="text-xs text-muted-foreground">总会话数</span>
                    <span className="text-xl font-semibold tabular-nums">
                      {overview?.counts?.sessions ?? 0}
                    </span>
                  </div>
                  <div className="flex flex-col gap-1 min-w-0 break-words">
                    <span className="text-xs text-muted-foreground">运行中</span>
                    <span className="text-xl font-semibold tabular-nums">
                      {overview?.counts?.running ?? 0}
                    </span>
                  </div>
                  <div className="flex flex-col gap-1 min-w-0 break-words">
                    <span className="text-xs text-muted-foreground">近 7 天 Token</span>
                    <span className="text-xl font-semibold tabular-nums">
                      {formatTokens(overview?.usageLite?.sevenDayTokens)}
                    </span>
                  </div>
                  <div className="flex flex-col gap-1 min-w-0 break-words">
                    <span className="text-xs text-muted-foreground">累计 Token</span>
                    <span className="text-xl font-semibold tabular-nums">
                      {formatTokens(overview?.usageLite?.totalTokens)}
                    </span>
                  </div>
                </div>

                {/* 主机资源使用率 */}
                {health && (
                  <div className="flex flex-col gap-4">
                    <ItemSeparator className="my-0 bg-border/45" />
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-semibold">主机资源</h3>
                      <span className="text-xs text-muted-foreground">
                        {health.cpu?.model || ""}
                        {health.cpu?.coreCount ? ` · ${health.cpu.coreCount} 核` : ""}
                      </span>
                    </div>

                    <div className="flex flex-col gap-4">
                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span>CPU 使用率</span>
                          <span className="text-muted-foreground tabular-nums">
                            {(health.cpu?.usagePercent ?? 0).toFixed(1)}%
                            {health.cpu?.loadAverage
                              ? `（负载 ${health.cpu.loadAverage.oneMinute.toFixed(2)}）`
                              : ""}
                          </span>
                        </div>
                        <Progress value={Math.min(100, health.cpu?.usagePercent ?? 0)} />
                      </div>

                      {health.memory && (
                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <span>系统内存</span>
                            <span className="text-muted-foreground tabular-nums">
                              {formatBytes(health.memory.usedBytes)} / {formatBytes(health.memory.totalBytes)}（
                              {health.memory.usedPercent.toFixed(1)}%）
                            </span>
                          </div>
                          <Progress value={Math.min(100, health.memory.usedPercent)} />
                        </div>
                      )}

                      {health.disks?.slice(0, 2).map((disk) => (
                        <div key={disk.path} className="flex flex-col gap-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="truncate">磁盘（{disk.label || disk.path}）</span>
                            <span className="shrink-0 text-muted-foreground tabular-nums">
                              {formatBytes(disk.usedBytes)} / {formatBytes(disk.totalBytes)}（
                              {disk.usedPercent.toFixed(1)}%）
                            </span>
                          </div>
                          <Progress value={Math.min(100, disk.usedPercent)} />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                </Card>
              </div>

              {/* 服务运行环境只读信息 */}
              <div className="flex flex-col gap-2">
                <h2 className="px-1 text-xs font-semibold text-muted-foreground">服务环境</h2>
                <Card className="grid gap-4 px-4 sm:grid-cols-2">
                  <div className="flex flex-col gap-1 min-w-0 break-words">
                    <span className="text-xs text-muted-foreground">Gateway 名称与版本</span>
                    <span className="text-sm font-semibold">
                      {connection?.gateway?.name || "rCodex Gateway"} · v
                      {connection?.gateway?.version || "—"}
                    </span>
                  </div>
                  <div className="flex flex-col gap-1 min-w-0 break-words">
                    <span className="text-xs text-muted-foreground">Node.js 与平台</span>
                    <span className="font-mono text-sm font-medium">
                      {health?.runtime?.nodeVersion || "—"} · {health?.runtime?.platform || "—"}/
                      {health?.runtime?.arch || "—"}
                    </span>
                  </div>
                  <div className="flex flex-col gap-1 min-w-0 break-words">
                    <span className="text-xs text-muted-foreground">服务进程 PID / 运行时长</span>
                    <span className="font-mono text-sm font-medium tabular-nums">
                      PID {health?.runtime?.pid ?? "—"} · {formatUptime(health?.runtime?.processUptimeSeconds)}
                    </span>
                  </div>
                  <div className="flex flex-col gap-1 min-w-0 break-words">
                    <span className="text-xs text-muted-foreground">进程内存占用</span>
                    <span className="font-mono text-sm font-medium tabular-nums">
                      RSS {formatBytes(health?.memory?.process?.rssBytes)} · Heap{" "}
                      {formatBytes(health?.memory?.process?.heapUsedBytes)}
                    </span>
                  </div>
                </Card>
              </div>
            </div>
          ) : section === "connection" ? (
            <div className="mx-auto flex max-w-4xl flex-col gap-6 pb-8">
              <div className="flex flex-col gap-2">
                <h2 className="px-1 text-xs font-semibold text-muted-foreground">连接与终端</h2>

                {/* 中继状态 */}
                <div className="flex flex-col gap-3 rounded-xl tonal-surface p-5">
                  <div className="flex items-center justify-between gap-2">
                    <Label
                      htmlFor="sys-relay-switch"
                      className="flex cursor-pointer items-center gap-2 font-normal"
                    >
                      <Link2Icon className="size-4 text-muted-foreground" />
                      <span className="text-sm font-semibold">公网中继（Relay）</span>
                    </Label>
                    <div className="flex items-center gap-2.5">
                      <Badge variant={relay?.connectionState === "connected" ? "secondary" : "outline"}>
                        {relay?.connectionState === "connected"
                          ? "已在线"
                          : relay?.enabled
                            ? relay.connectionState || "连接中"
                            : "未开启"}
                      </Badge>
                      {relay?.configured && (
                        <Switch
                          id="sys-relay-switch"
                          checked={Boolean(relay.enabled)}
                          onCheckedChange={async (checked) => {
                            try {
                              const updated = await platformApi.updateRelay(checked)
                              setRelay(updated)
                              toast.add({
                                title: checked ? "已开启公网中继" : "已关闭公网中继",
                                type: "success",
                              })
                            } catch (err) {
                              toast.add({
                                title: "切换中继状态失败",
                                description: err instanceof Error ? err.message : "请稍后重试",
                                type: "error",
                              })
                            }
                          }}
                        />
                      )}
                    </div>
                  </div>

                  {relay?.publicBaseUrl && (
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-muted px-3 py-2">
                      <span className="truncate font-mono text-xs">{relay.publicBaseUrl}</span>
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => copyValue("relay", relay.publicBaseUrl)}
                      >
                        {copiedKey === "relay" ? <CheckIcon /> : <CopyIcon />}
                      </Button>
                    </div>
                  )}

                  {relay?.e2eeEnabled && (
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <ShieldCheckIcon className="size-3.5 text-success" />
                      <span>端到端加密已启用</span>
                      {relay.e2eeSafetyNumber && (
                        <span className="font-mono text-foreground/80">
                          安全码：{relay.e2eeSafetyNumber}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* 局域网地址 */}
              {connection?.urls?.all && connection.urls.all.length > 0 && (
                <div className="flex flex-col gap-2">
                  <h3 className="text-sm font-semibold">本地与局域网入口</h3>
                  <div className="flex flex-col gap-1.5">
                    {connection.urls.all.map((url) => (
                      <div
                        key={url}
                        className="flex items-center justify-between gap-2 rounded-xl tonal-surface px-4 py-2.5"
                      >
                        <span className="truncate font-mono text-xs">{url}</span>
                        <Button size="xs" variant="ghost" onClick={() => copyValue(url, url)}>
                          {copiedKey === url ? <CheckIcon /> : <CopyIcon />}
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <Separator />

              {/* 二维码区（所有动态 SVG 经严格净化后以 <img> 安全上下文渲染） */}
              <div className="grid gap-4 sm:grid-cols-3">
                {(() => {
                  const gatewayQrUrl = safeSvgToDataUrl(connection?.qr?.gatewayConnectSvg)
                  const androidQrUrl = safeSvgToDataUrl(connection?.qr?.androidApkSvg)
                  const iosQrUrl = safeSvgToDataUrl(connection?.qr?.iosIpaSvg)
                  const connectUri = connection?.qr?.gatewayConnectUri
                  const renderCopyConnectButton = (size: "xs" | "sm") =>
                    connectUri ? (
                      <Button
                        type="button"
                        size={size}
                        variant="secondary"
                        onClick={() => copyValue("gateway-connect-uri", connectUri)}
                      >
                        {copiedKey === "gateway-connect-uri" ? (
                          <CheckIcon data-icon="inline-start" />
                        ) : (
                          <CopyIcon data-icon="inline-start" />
                        )}
                        {copiedKey === "gateway-connect-uri" ? "已复制" : "复制配对链接"}
                      </Button>
                    ) : null
                  return (
                    <>
                      {gatewayQrUrl && (
                        <div className="flex flex-col items-center gap-3 rounded-xl tonal-surface p-4 text-center">
                          <button
                            type="button"
                            onClick={() => setQrPreviewOpen(true)}
                            aria-label="放大查看连接二维码"
                            className="flex size-56 cursor-pointer items-center justify-center overflow-hidden rounded-xl bg-white p-2.5 shadow-xs transition-shadow hover:ring-2 hover:ring-ring/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                          >
                            <img
                              src={gatewayQrUrl}
                              alt="移动端扫码连接二维码"
                              style={{ imageRendering: "pixelated" }}
                              className="size-full object-contain"
                              draggable={false}
                            />
                          </button>
                          <div className="flex flex-col items-center gap-1">
                            <span className="text-sm font-medium">移动端扫码连接</span>
                            <span className="text-xs text-muted-foreground">
                              打开 rCodex App 扫一扫配对
                            </span>
                            <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1.5">
                              <Button
                                type="button"
                                size="xs"
                                variant="ghost"
                                onClick={() => setQrPreviewOpen(true)}
                              >
                                <Maximize2Icon data-icon="inline-start" />
                                放大预览
                              </Button>
                              {renderCopyConnectButton("xs")}
                            </div>
                            {connectUri && (
                              <span className="mt-1 text-[11px] text-muted-foreground">
                                链接短期有效，请勿分享给他人
                              </span>
                            )}
                          </div>
                          <Dialog open={qrPreviewOpen} onOpenChange={setQrPreviewOpen}>
                            <DialogContent className="sm:max-w-[400px]">
                              <DialogHeader>
                                <DialogTitle>移动端扫码连接</DialogTitle>
                              </DialogHeader>
                              <div className="flex flex-col items-center gap-3 pt-1">
                                <div className="flex size-[340px] max-w-full items-center justify-center overflow-hidden rounded-xl bg-white p-3.5 shadow-xs">
                                  <img
                                    src={gatewayQrUrl}
                                    alt="移动端扫码连接二维码"
                                    style={{ imageRendering: "pixelated" }}
                                    className="size-full object-contain"
                                    draggable={false}
                                  />
                                </div>
                                {renderCopyConnectButton("sm")}
                                {connectUri && (
                                  <p className="text-center text-xs text-muted-foreground">
                                    链接短期有效，请勿分享给他人
                                  </p>
                                )}
                              </div>
                            </DialogContent>
                          </Dialog>
                        </div>
                      )}

                      {androidQrUrl && (
                        <div className="flex flex-col items-center gap-3 rounded-xl tonal-surface p-4 text-center">
                          <div className="flex size-40 items-center justify-center overflow-hidden rounded-lg bg-white p-2">
                            <img
                              src={androidQrUrl}
                              alt="Android 客户端下载二维码"
                              className="size-full object-contain"
                              draggable={false}
                            />
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-sm font-medium">Android 客户端</span>
                            {connection?.downloads?.androidApkUrl && (
                              <Button
                                size="xs"
                                variant="ghost"
                                render={
                                  <a
                                    href={connection.downloads.androidApkUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                  />
                                }
                                nativeButton={false}
                              >
                                <DownloadIcon data-icon="inline-start" />
                                下载 APK
                              </Button>
                            )}
                          </div>
                        </div>
                      )}

                      {iosQrUrl && (
                        <div className="flex flex-col items-center gap-3 rounded-xl tonal-surface p-4 text-center">
                          <div className="flex size-40 items-center justify-center overflow-hidden rounded-lg bg-white p-2">
                            <img
                              src={iosQrUrl}
                              alt="iOS 客户端下载二维码"
                              className="size-full object-contain"
                              draggable={false}
                            />
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-sm font-medium">iOS 客户端</span>
                            {connection?.downloads?.iosIpaUrl && (
                              <Button
                                size="xs"
                                variant="ghost"
                                render={
                                  <a
                                    href={connection.downloads.iosIpaUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                  />
                                }
                                nativeButton={false}
                              >
                                <DownloadIcon data-icon="inline-start" />
                                下载 IPA
                              </Button>
                            )}
                          </div>
                        </div>
                      )}
                    </>
                  )
                })()}
              </div>

              <Separator />

              <SystemBoardsPanel refreshSignal={refreshSignal} />
            </div>
          ) : (
            <div className="mx-auto flex max-w-4xl flex-col gap-6 pb-8">
              <div className="flex flex-col gap-2">
                <h2 className="px-1 text-xs font-semibold text-muted-foreground">
                  <span id="system/runtime">运行参数</span>
                </h2>

                {/* CLI 并发上限（热生效，作用于 Antigravity / DevEco Code） */}
                <div className="flex flex-col gap-3 rounded-xl tonal-surface p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-sm font-semibold">CLI 并发上限</span>
                    <span className="text-xs text-muted-foreground">
                      限制 Antigravity / DevEco Code 同时运行数，调低不影响进行中的对话
                    </span>
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    当前 {runtimeSettings.acpMaxProcesses} 路
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1.5">
                      <Input
                        type="number"
                        min={minAcp}
                        max={maxAcp}
                        step={1}
                        value={acpMaxInput}
                        disabled={savingRuntimeSettings}
                        onChange={(e) => editAcp(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && acpMaxDirty && !savingRuntimeSettings) {
                            e.preventDefault()
                            void handleSaveRuntimeSettings()
                          }
                        }}
                        aria-label="CLI 并发上限"
                        className="h-8 w-20 bg-background font-mono text-xs tabular-nums"
                      />
                      <span data-i18n-ignore="true" className="text-xs text-muted-foreground">
                        {isEnglish ? "slots" : "路"}
                      </span>
                    </div>

                    <div className="flex items-center gap-1">
                      {ACP_CONCURRENCY_PRESETS.map((preset) => {
                        const selected = parsedAcpMax === preset
                        return (
                          <Button
                            key={preset}
                            type="button"
                            size="xs"
                            variant={selected ? "secondary" : "outline"}
                            disabled={savingRuntimeSettings}
                            onClick={() => editAcp(String(preset))}
                            className="tabular-nums"
                          >
                            {preset}
                          </Button>
                        )
                      })}
                    </div>
                  </div>

                  <Button
                    type="button"
                    size="sm"
                    disabled={savingRuntimeSettings || !acpMaxDirty}
                    onClick={() => void handleSaveRuntimeSettings()}
                  >
                    {savingRuntimeSettings ? (
                      <Spinner data-icon="inline-start" />
                    ) : (
                      <SaveIcon data-icon="inline-start" />
                    )}
                    保存配置
                  </Button>
                </div>

                {!acpMaxValid ? (
                  <p className="text-[11px] text-destructive">
                    请输入 {minAcp} 至 {maxAcp} 之间的整数。
                  </p>
                ) : (
                  <p className="text-[11px] text-muted-foreground">
                    可调范围 {minAcp} ~ {maxAcp}（默认 {runtimeSettings.defaultAcpMaxProcesses}{" "}
                    路）；单路 CLI 进程约占 150~350 MB 内存，请结合宿主机内存按需设置。
                  </p>
                )}
              </div>
              </div>

              {supportsHops && (
                <form
                  className="flex min-w-0 flex-col gap-3 rounded-xl tonal-surface p-3 sm:p-4"
                  noValidate
                  onSubmit={(event) => {
                    event.preventDefault()
                    void handleSaveHops()
                  }}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <label htmlFor="deploy-verification-hops" className="text-sm font-semibold">
                        部署验收接力步数上限
                      </label>
                      <span className="text-xs text-muted-foreground">
                        仅影响部署重启后的自动验收，不改变普通群聊的接力上限。
                      </span>
                    </div>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums" aria-live="polite">
                      {t(`当前 ${currentHops} 步`)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-1.5">
                      <Input
                        id="deploy-verification-hops"
                        type="number"
                        inputMode="numeric"
                        min={minHops}
                        max={maxHops}
                        step={1}
                        value={hopsInput}
                        disabled={savingHops}
                        onChange={(e) =>
                          setHopsDraft(e.target.value === String(currentHops) ? null : e.target.value)
                        }
                        aria-invalid={!hopsValid}
                        aria-describedby={hopsHintId}
                        className="h-8 w-20 bg-background font-mono text-xs tabular-nums"
                      />
                      <span data-i18n-ignore="true" className="text-xs text-muted-foreground">
                        {isEnglish ? (parsedHops === 1 ? "step" : "steps") : "步"}
                      </span>
                    </div>
                    <Button type="submit" size="sm" disabled={savingHops || !hopsDirty}>
                      {savingHops ? (
                        <Spinner data-icon="inline-start" />
                      ) : (
                        <SaveIcon data-icon="inline-start" />
                      )}
                      保存配置
                    </Button>
                  </div>
                  <p
                    id={hopsHintId}
                    aria-live="polite"
                    className={cn("text-[11px]", hopsValid ? "text-muted-foreground" : "text-destructive")}
                  >
                    {hopsValid
                      ? t(`可调范围 ${minHops} ~ ${maxHops}（默认 ${defaultHops} 步）。`)
                      : t(`请输入 ${minHops} 至 ${maxHops} 之间的整数。`)}
                  </p>
                </form>
              )}

              {/* 群聊执行并发（热生效，不打断已经开始的回合） */}
              <div className="flex flex-col gap-4 rounded-xl tonal-surface p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-sm font-semibold">群聊执行并发</span>
                    <span className="text-xs text-muted-foreground">
                      控制同一智能体跨群以及所有群聊合计的同时执行数，保存后立即生效
                    </span>
                  </div>
                  <span data-i18n-ignore="true" className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {isEnglish
                      ? `Current ${currentPerBotConcurrency} / ${currentGlobalConcurrency} slots`
                      : `当前 ${currentPerBotConcurrency} / ${currentGlobalConcurrency} 路`}
                  </span>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="botgroup-per-bot-concurrency">单智能体跨群最大并发</Label>
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        id="botgroup-per-bot-concurrency"
                        type="number"
                        min={BOTGROUP_MIN_PER_BOT_CONCURRENCY}
                        max={BOTGROUP_MAX_PER_BOT_CONCURRENCY}
                        step={1}
                        value={perBotConcurrencyInput}
                        disabled={savingBotGroupConcurrency}
                        onChange={(e) => setPerBotConcurrencyInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && botGroupConcurrencyDirty && !savingBotGroupConcurrency) {
                            e.preventDefault()
                            void handleSaveBotGroupConcurrency()
                          }
                        }}
                        aria-label="单智能体跨群最大并发"
                        className="h-8 w-20 bg-background font-mono text-xs tabular-nums"
                      />
                      <span data-i18n-ignore="true" className="text-xs text-muted-foreground">
                        {isEnglish ? "slots" : "路"}
                      </span>
                    </div>
                    {!perBotConcurrencyValid && (
                      <p className="text-[11px] text-destructive">
                        请输入 {BOTGROUP_MIN_PER_BOT_CONCURRENCY} 至 {BOTGROUP_MAX_PER_BOT_CONCURRENCY} 之间的整数。
                      </p>
                    )}
                  </div>

                  <div className="flex flex-col gap-2">
                    <Label htmlFor="botgroup-global-concurrency">全局群聊最大并发</Label>
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        id="botgroup-global-concurrency"
                        type="number"
                        min={BOTGROUP_MIN_GLOBAL_CONCURRENCY}
                        max={BOTGROUP_MAX_GLOBAL_CONCURRENCY}
                        step={1}
                        value={globalConcurrencyInput}
                        disabled={savingBotGroupConcurrency}
                        onChange={(e) => setGlobalConcurrencyInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && botGroupConcurrencyDirty && !savingBotGroupConcurrency) {
                            e.preventDefault()
                            void handleSaveBotGroupConcurrency()
                          }
                        }}
                        aria-label="全局群聊最大并发"
                        className="h-8 w-20 bg-background font-mono text-xs tabular-nums"
                      />
                      <span data-i18n-ignore="true" className="text-xs text-muted-foreground">
                        {isEnglish ? "slots" : "路"}
                      </span>
                    </div>
                    {!globalConcurrencyValid && (
                      <p className="text-[11px] text-destructive">
                        请输入 {BOTGROUP_MIN_GLOBAL_CONCURRENCY} 至 {BOTGROUP_MAX_GLOBAL_CONCURRENCY} 之间的整数。
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/50 pt-3">
                  <div className="flex items-center gap-1">
                    {BOTGROUP_CONCURRENCY_PRESETS.map((preset) => {
                      const selected = parsedPerBotConcurrency === preset && parsedGlobalConcurrency === preset
                      return (
                        <Button
                          key={preset}
                          type="button"
                          size="xs"
                          variant={selected ? "secondary" : "outline"}
                          disabled={savingBotGroupConcurrency}
                          onClick={() => {
                            setPerBotConcurrencyInput(String(preset))
                            setGlobalConcurrencyInput(String(preset))
                          }}
                          className="tabular-nums"
                        >
                          {preset}
                        </Button>
                      )
                    })}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    disabled={savingBotGroupConcurrency || !botGroupConcurrencyDirty}
                    onClick={() => void handleSaveBotGroupConcurrency()}
                  >
                    {savingBotGroupConcurrency ? (
                      <Spinner data-icon="inline-start" />
                    ) : (
                      <SaveIcon data-icon="inline-start" />
                    )}
                    保存配置
                  </Button>
                </div>
                <p data-i18n-ignore="true" className="text-[11px] text-muted-foreground">
                  {isEnglish
                    ? `Adjustable range: ${BOTGROUP_MIN_PER_BOT_CONCURRENCY}–${BOTGROUP_MAX_PER_BOT_CONCURRENCY} slots per agent; ${BOTGROUP_MIN_GLOBAL_CONCURRENCY}–${BOTGROUP_MAX_GLOBAL_CONCURRENCY} globally. Lowering the limits does not interrupt active turns.`
                    : `可调范围：单智能体 ${BOTGROUP_MIN_PER_BOT_CONCURRENCY} ~ ${BOTGROUP_MAX_PER_BOT_CONCURRENCY} 路；全局 ${BOTGROUP_MIN_GLOBAL_CONCURRENCY} ~ ${BOTGROUP_MAX_GLOBAL_CONCURRENCY} 路。调低不会中断正在执行的回合。`}
                </p>
              </div>

              {/* 群聊默认智能认领模型（原「群聊协作」迁入） */}
              <div className="flex flex-col gap-4 rounded-xl tonal-surface p-4">
                <div className="flex flex-col gap-1">
                  <h3 className="text-sm font-semibold">默认智能认领模型</h3>
                  <p className="text-xs text-muted-foreground">
                    未 @ 成员时的默认接活模型（单个群可在「编辑群」覆盖）
                  </p>
                </div>

                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <ModelPickerPopover
                      catalog={modelCatalog}
                      value={autoRouteVal}
                      onChange={setAutoRouteVal}
                      placeholder="不启用轻量模型（默认由群 Lead 接手）"
                      showRuntimeControls
                      triggerVariant="outline"
                    />
                    {Boolean(autoRouteVal.providerConfigId || autoRouteVal.model) && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setAutoRouteVal({ provider: "", providerConfigId: "", model: "" })
                        }
                      >
                        清除设置
                      </Button>
                    )}
                  </div>
                  {(() => {
                    const selected = providers.find((p) => p.id === autoRouteVal.providerConfigId)
                    if (selected && !selected.baseUrl) {
                      return (
                        <p className="text-[11px] text-warning-foreground">
                          「{selected.displayName || selected.id}」为本地 CLI 模型源，建议优先选择带 API 地址的模型源以获得秒级认领响应。
                        </p>
                      )
                    }
                    return null
                  })()}
                </div>

                <div className="flex items-center justify-end gap-2 border-t border-border/50 pt-3">
                  <Button
                    type="button"
                    size="sm"
                    disabled={savingAutoRoute}
                    onClick={() => void handleSaveAutoRoute()}
                  >
                    {savingAutoRoute ? (
                      <Spinner data-icon="inline-start" />
                    ) : (
                      <SaveIcon data-icon="inline-start" />
                    )}
                    保存设置
                  </Button>
                </div>
              </div>
            </div>
          )}
        </ScrollArea>
      </section>
    </div>
  )
}
