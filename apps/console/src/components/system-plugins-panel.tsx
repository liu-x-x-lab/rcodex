import { catalogGrid, CatalogSearch, useCatalogQuery } from "@/components/catalog-controls"
import * as React from "react"
import {
  AlertTriangleIcon,
  ArrowUpCircleIcon,
  CheckIcon,
  ChevronDownIcon,
  Code2Icon,
  CopyIcon,
  EllipsisIcon,
  FolderInputIcon,
  GitBranchIcon,
  PlusIcon,
  PuzzleIcon,
  RefreshCwIcon,
} from "lucide-react"
import { PluginAddDialog, type AddPluginInitialTab } from "@/components/plugins/plugin-add-dialog"
import { PluginAuditDialog } from "@/components/plugins/plugin-audit-dialog"
import { PluginCard } from "@/components/plugins/plugin-card"
import {
  PluginMigrateAlertDialog,
  PluginPermissionAlertDialog,
  PluginRollbackAlertDialog,
  PluginUninstallAlertDialog,
} from "@/components/plugins/plugin-confirm-dialogs"
import { PluginLogsDialog } from "@/components/plugins/plugin-logs-dialog"
import { PluginSettingsDialog } from "@/components/plugins/plugin-settings-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { copyTextToClipboard } from "@/lib/clipboard-files"
import {
  pluginsApi,
  type PluginRecommendedSkill,
  type PluginView,
} from "@/lib/plugins-api"
import {
  notifySkillCenterChanged,
  skillCenterApi,
  slugifySkillId,
  type MigrateConflictStrategy,
} from "@/lib/skill-center-api"

const MIGRATE_DISMISSED_KEY = "rcodex:plugin-migrate-dismissed"

type PluginCapFilter = "all" | "panels" | "fileViewers" | "commands" | "updatable"

function readDismissedMigrateIds(): Set<string> {
  try {
    const raw = window.localStorage.getItem(MIGRATE_DISMISSED_KEY)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? new Set(parsed.filter((v): v is string => typeof v === "string")) : new Set()
  } catch {
    return new Set()
  }
}

function saveDismissedMigrateIds(next: Set<string>): void {
  try {
    window.localStorage.setItem(MIGRATE_DISMISSED_KEY, JSON.stringify(Array.from(next)))
  } catch {
    // 忽略本地存储写入异常
  }
}

export function isPluginIssueFlagged(plugin: PluginView): boolean {
  const hasEscalation = plugin.needsPermissionConfirm && (plugin.addedCapabilities?.length ?? 0) > 0
  return Boolean(plugin.manifestError) || plugin.circuitOpen || hasEscalation
}

function hasPluginUpdate(plugin: PluginView): boolean {
  const nextVer = plugin.availableUpdate?.version || plugin.latestVersion
  return Boolean(plugin.hasUpdate || (nextVer && plugin.version && nextVer !== plugin.version))
}

interface SystemPluginsPanelProps {
  refreshSignal?: number
  highlightPluginId?: string
  onPluginsLoaded?: (plugins: PluginView[]) => void
  onIssueChange?: (hasIssue: boolean) => void
  onOpenSkills?: () => void
  onSwitchToMarket?: () => void
  /** 嵌入分段视图时隐藏独立大标题 */
  embedded?: boolean
}

export function SystemPluginsPanel({
  refreshSignal = 0,
  highlightPluginId = "",
  onPluginsLoaded,
  onIssueChange,
  onOpenSkills,
  onSwitchToMarket,
  embedded = false,
}: SystemPluginsPanelProps) {
  const [loading, setLoading] = React.useState(true)
  const [rescanning, setRescanning] = React.useState(false)
  const [checkingAllUpdates, setCheckingAllUpdates] = React.useState(false)
  const [pluginsDir, setPluginsDir] = React.useState("~/.rcodex/plugins")
  const [maxPlugins, setMaxPlugins] = React.useState(50)
  const [plugins, setPlugins] = React.useState<PluginView[]>([])
  const [query, setQuery] = React.useState("")
  const [onlyIssues, setOnlyIssues] = React.useState(false)
  const [capFilter, setCapFilter] = React.useState<PluginCapFilter>("all")
  const [copiedDir, setCopiedDir] = React.useState(false)
  const [highlightedId, setHighlightedId] = React.useState("")
  const [pendingIds, setPendingIds] = React.useState<Record<string, boolean>>({})
  const [dismissedMigrateIds, setDismissedMigrateIds] = React.useState<Set<string>>(() =>
    readDismissedMigrateIds()
  )

  // 弹窗 / 抽屉状态
  const [addDialogOpen, setAddDialogOpen] = React.useState(false)
  const [addInitialTab, setAddInitialTab] = React.useState<AddPluginInitialTab>("git")
  const [settingsTarget, setSettingsTarget] = React.useState<{
    plugin: PluginView
    enableAfterSave: boolean
  } | null>(null)
  const [logsPluginId, setLogsPluginId] = React.useState<string | null>(null)
  const [auditPluginId, setAuditPluginId] = React.useState<string | null>(null)
  const [permTarget, setPermTarget] = React.useState<PluginView | null>(null)
  const [rollbackTarget, setRollbackTarget] = React.useState<PluginView | null>(null)
  const [migrateTarget, setMigrateTarget] = React.useState<PluginView | null>(null)
  const [migrateStrategy, setMigrateStrategy] = React.useState<MigrateConflictStrategy>("skip")
  const [migrateHasConflict, setMigrateHasConflict] = React.useState(false)
  const [uninstallTarget, setUninstallTarget] = React.useState<PluginView | null>(null)

  React.useEffect(() => {
    if (!highlightPluginId) return
    setHighlightedId(highlightPluginId)
    const timer = window.setTimeout(() => setHighlightedId(""), 3500)
    return () => window.clearTimeout(timer)
  }, [highlightPluginId])

  const syncIssueFlag = React.useCallback(
    (list: PluginView[]) => {
      onIssueChange?.(list.some(isPluginIssueFlagged))
      onPluginsLoaded?.(list)
    },
    [onIssueChange, onPluginsLoaded]
  )

  const applyListResponse = React.useCallback(
    (resp: { pluginsDir?: string; maxPlugins?: number; plugins?: PluginView[] }) => {
      if (resp.pluginsDir) setPluginsDir(resp.pluginsDir)
      if (typeof resp.maxPlugins === "number") setMaxPlugins(resp.maxPlugins)
      const nextList = Array.isArray(resp.plugins) ? resp.plugins : []
      setPlugins(nextList)
      syncIssueFlag(nextList)
    },
    [syncIssueFlag]
  )

  const upsertPlugin = React.useCallback(
    (updated: PluginView) => {
      setPlugins((prev) => {
        const exists = prev.some((p) => p.id === updated.id)
        const next = exists
          ? prev.map((p) => (p.id === updated.id ? updated : p))
          : [updated, ...prev]
        syncIssueFlag(next)
        return next
      })
    },
    [syncIssueFlag]
  )

  const loadPlugins = React.useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true)
      try {
        const resp = await pluginsApi.list()
        applyListResponse(resp)
      } catch (err) {
        toast.add({
          title: "加载插件列表失败",
          description: err instanceof Error ? err.message : "请稍后重试",
          type: "error",
        })
      } finally {
        if (!silent) setLoading(false)
      }
    },
    [applyListResponse]
  )

  React.useEffect(() => {
    void loadPlugins(false)
  }, [loadPlugins, refreshSignal])

  async function handleRescan() {
    if (rescanning) return
    setRescanning(true)
    try {
      const resp = await pluginsApi.rescan()
      applyListResponse(resp)
      toast.add({
        title: "已重新扫描插件目录",
        description: `共发现 ${resp.plugins?.length ?? 0} 个插件`,
        type: "success",
      })
    } catch (err) {
      toast.add({
        title: "重新扫描失败",
        description: err instanceof Error ? err.message : "请检查目录权限后重试",
        type: "error",
      })
    } finally {
      setRescanning(false)
    }
  }

  function setCardPending(id: string, active: boolean) {
    setPendingIds((prev) => {
      const next = { ...prev }
      if (active) next[id] = true
      else delete next[id]
      return next
    })
  }

  async function executeEnable(plugin: PluginView, confirmPermissions = false) {
    setCardPending(plugin.id, true)
    try {
      const resp = await pluginsApi.enable(plugin.id, confirmPermissions)
      if (resp.plugin) {
        upsertPlugin(resp.plugin)
      } else {
        await loadPlugins(true)
      }
      toast.add({
        title: `已启用「${plugin.name || plugin.id}」`,
        description: "已即时生效，无需重启。",
        type: "success",
      })
    } catch (err) {
      toast.add({
        title: "启用插件失败",
        description: err instanceof Error ? err.message : "请检查配置或清单状态",
        type: "error",
      })
    } finally {
      setCardPending(plugin.id, false)
    }
  }

  async function executeDisable(plugin: PluginView) {
    setCardPending(plugin.id, true)
    try {
      const resp = await pluginsApi.disable(plugin.id)
      if (resp.plugin) {
        upsertPlugin(resp.plugin)
      } else {
        await loadPlugins(true)
      }
      toast.add({ title: `已停用「${plugin.name || plugin.id}」`, type: "info" })
    } catch (err) {
      toast.add({
        title: "停用插件失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setCardPending(plugin.id, false)
    }
  }

  function handleToggleEnabled(plugin: PluginView, nextEnabled: boolean) {
    if (pendingIds[plugin.id] || plugin.manifestError) return
    if (!nextEnabled) {
      void executeDisable(plugin)
      return
    }
    if ((plugin.missingRequiredSettings?.length ?? 0) > 0) {
      setSettingsTarget({ plugin, enableAfterSave: true })
      return
    }
    if (plugin.needsPermissionConfirm) {
      setPermTarget(plugin)
      return
    }
    void executeEnable(plugin, false)
  }

  async function handleConfirmPermissions(plugin: PluginView) {
    await executeEnable(plugin, true)
    setPermTarget(null)
  }

  async function handleSettingsSaved(updated: PluginView | undefined, enableAfterSave: boolean) {
    if (updated) {
      upsertPlugin(updated)
    } else {
      await loadPlugins(true)
    }
    if (!enableAfterSave || !updated) return
    if ((updated.missingRequiredSettings?.length ?? 0) > 0) return
    if (updated.needsPermissionConfirm) {
      setPermTarget(updated)
      return
    }
    await executeEnable(updated, false)
  }

  async function handleResetCircuit(plugin: PluginView) {
    if (pendingIds[plugin.id]) return
    setCardPending(plugin.id, true)
    try {
      const resp = await pluginsApi.resetHooks(plugin.id)
      if (resp.plugin) {
        upsertPlugin(resp.plugin)
      } else {
        await loadPlugins(true)
      }
      toast.add({ title: `已恢复「${plugin.name || plugin.id}」运行状态`, type: "success" })
    } catch (err) {
      toast.add({
        title: "恢复失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setCardPending(plugin.id, false)
    }
  }

  async function handleCheckAllUpdates() {
    if (checkingAllUpdates || loading) return
    setCheckingAllUpdates(true)
    try {
      const resp = await pluginsApi.checkAllUpdates()
      if (Array.isArray(resp.plugins)) {
        applyListResponse({ plugins: resp.plugins })
      }
      const updatable = resp.summary?.updatable ?? 0
      const failed = resp.summary?.failed ?? 0
      if (failed > 0) {
        toast.add({
          title: `检测完成：${updatable} 个可更新，${failed} 个检查失败`,
          type: updatable > 0 ? "info" : "warning",
        })
      } else if (updatable > 0) {
        toast.add({
          title: `发现 ${updatable} 个插件有新内容`,
          type: "info",
        })
      } else {
        toast.add({ title: "全部插件均为最新", type: "success" })
      }
    } catch (err) {
      toast.add({
        title: "检查更新失败",
        description: err instanceof Error ? err.message : "请检查仓库或网络状态",
        type: "error",
      })
    } finally {
      setCheckingAllUpdates(false)
    }
  }

  async function handleCheckPluginUpdate(plugin: PluginView) {
    if (pendingIds[plugin.id]) return
    setCardPending(plugin.id, true)
    const label = plugin.name || plugin.id
    try {
      const resp = await pluginsApi.checkPluginUpdate(plugin.id)
      if (resp.plugin) {
        upsertPlugin(resp.plugin)
      }
      const res = resp.result
      if (res.status === "error") {
        toast.add({
          title: "检查更新失败",
          description: res.error || "请检查仓库或网络状态",
          type: "error",
        })
      } else if (res.status === "skipped") {
        toast.add({ title: `「${label}」为本地插件，无需检查远端`, type: "info" })
      } else if (res.hasUpdate) {
        if (res.updateKind === "version" && res.latestVersion) {
          toast.add({ title: `「${label}」可更新至 v${res.latestVersion}`, type: "info" })
        } else {
          toast.add({ title: `「${label}」检测到新提交`, type: "info" })
        }
      } else {
        toast.add({ title: `「${label}」已是最新`, type: "success" })
      }
    } catch (err) {
      toast.add({
        title: "检查更新失败",
        description: err instanceof Error ? err.message : "请检查仓库或网络状态",
        type: "error",
      })
    } finally {
      setCardPending(plugin.id, false)
    }
  }

  async function handleUpdatePlugin(plugin: PluginView) {
    if (pendingIds[plugin.id]) return
    setCardPending(plugin.id, true)
    const label = plugin.name || plugin.id
    try {
      const resp = await pluginsApi.updatePlugin(plugin.id)
      if (resp.plugin) {
        upsertPlugin(resp.plugin)
        if (resp.plugin.needsPermissionConfirm && (resp.plugin.addedCapabilities?.length ?? 0) > 0) {
          setPermTarget(resp.plugin)
          toast.add({
            title: `「${label}」已更新，请确认新增权限`,
            type: "info",
          })
          return
        }
      } else {
        await loadPlugins(true)
      }
      if (resp.changed === false) {
        toast.add({ title: `「${label}」已是最新可用版本`, type: "success" })
      } else if (resp.plugin?.version && resp.plugin.version !== plugin.version) {
        toast.add({ title: `「${label}」已升级至 v${resp.plugin.version}`, type: "success" })
      } else {
        toast.add({ title: `「${label}」已更新至最新提交`, type: "success" })
      }
    } catch (err) {
      toast.add({
        title: "更新插件失败",
        description: err instanceof Error ? err.message : "请检查仓库或网络状态",
        type: "error",
      })
    } finally {
      setCardPending(plugin.id, false)
    }
  }

  async function handleConfirmRollback(plugin: PluginView) {
    if (pendingIds[plugin.id]) return
    setCardPending(plugin.id, true)
    try {
      const resp = await pluginsApi.rollbackPlugin(plugin.id)
      if (resp.plugin) {
        upsertPlugin(resp.plugin)
      } else {
        await loadPlugins(true)
      }
      setRollbackTarget(null)
      setPermTarget(null)
      toast.add({ title: `已将「${plugin.name || plugin.id}」回滚至上一版本`, type: "success" })
    } catch (err) {
      toast.add({
        title: "回滚失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setCardPending(plugin.id, false)
    }
  }

  async function handleOpenMigrateDialog(plugin: PluginView) {
    setMigrateStrategy("skip")
    setMigrateHasConflict(false)
    setMigrateTarget(plugin)
    try {
      const [skillsResp, mcpResp] = await Promise.all([
        skillCenterApi.listSkills().catch(() => null),
        skillCenterApi.listMcpServers().catch(() => null),
      ])
      const existingSkillNames = new Set(
        (skillsResp?.items ?? []).map((s) => s.name.toLowerCase())
      )
      const existingMcpNames = new Set(
        (mcpResp?.items ?? []).map((m) => m.name.toLowerCase())
      )
      const hasSkillDup = (plugin.capabilities?.skills ?? []).some((s) =>
        existingSkillNames.has(s.toLowerCase())
      )
      const hasMcpDup = (plugin.capabilities?.mcpServers ?? []).some((m) =>
        existingMcpNames.has(m.toLowerCase())
      )
      if (hasSkillDup || hasMcpDup) {
        setMigrateHasConflict(true)
      }
    } catch {
      // 预检失败不影响打开迁移确认框
    }
  }

  async function handleConfirmMigrate(plugin: PluginView) {
    if (pendingIds[plugin.id]) return
    setCardPending(plugin.id, true)
    try {
      const hasSkills = (plugin.capabilities?.skills?.length ?? 0) > 0 && !plugin.migratedCapabilities?.skills
      const hasMcp =
        (plugin.capabilities?.mcpServers?.length ?? 0) > 0 && !plugin.migratedCapabilities?.mcpServers
      const resp = await skillCenterApi.migrateFromPlugin(plugin.id, {
        skills: hasSkills,
        mcpServers: hasMcp,
        conflictStrategy: migrateStrategy,
      })
      notifySkillCenterChanged()
      setMigrateTarget(null)
      await loadPlugins(true)
      toast.add({
        title: `已迁入 ${resp.migratedSkills} 项技能与 ${resp.migratedMcpServers} 项 MCP`,
        description: onOpenSkills ? "可前往「技能」页统一配置作用域。" : undefined,
        type: "success",
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : "请稍后重试"
      if (msg.includes("409") || msg.includes("冲突") || msg.toLowerCase().includes("conflict")) {
        setMigrateHasConflict(true)
      }
      toast.add({ title: "迁移失败", description: msg, type: "error" })
    } finally {
      setCardPending(plugin.id, false)
    }
  }

  function handleDismissMigrationHint(pluginId: string) {
    setDismissedMigrateIds((prev) => {
      const next = new Set(prev)
      next.add(pluginId)
      saveDismissedMigrateIds(next)
      return next
    })
  }

  async function handleEnableRecommendedSkill(plugin: PluginView, skill: PluginRecommendedSkill) {
    if (pendingIds[plugin.id]) return
    setCardPending(plugin.id, true)
    try {
      const baseId = slugifySkillId(skill.id || skill.name) || "recommended-skill"
      await skillCenterApi.createSkill({
        id: baseId,
        name: skill.name || skill.id,
        description: skill.reason || `由插件「${plugin.name || plugin.id}」推荐`,
        repoUrl: skill.repoUrl || undefined,
        markdown: skill.repoUrl
          ? undefined
          : `# ${skill.name || skill.id}\n\n${skill.reason || "插件推荐配套技能。"}\n`,
      })
      toast.add({
        title: `已启用推荐技能「${skill.name || skill.id}」`,
        description: onOpenSkills ? "可在「技能」页配置应用范围。" : undefined,
        type: "success",
      })
    } catch (err) {
      toast.add({
        title: "启用推荐技能失败",
        description: err instanceof Error ? err.message : "技能中心可能已存在同名技能",
        type: "error",
      })
    } finally {
      setCardPending(plugin.id, false)
    }
  }

  async function handleConfirmUninstall(plugin: PluginView, deleteFiles: boolean) {
    setCardPending(plugin.id, true)
    try {
      await pluginsApi.remove(plugin.id, deleteFiles)
      setPlugins((prev) => {
        const next = prev.filter((p) => p.id !== plugin.id)
        syncIssueFlag(next)
        return next
      })
      if (logsPluginId === plugin.id) setLogsPluginId(null)
      if (auditPluginId === plugin.id) setAuditPluginId(null)
      toast.add({ title: `已卸载「${plugin.name || plugin.id}」`, type: "success" })
      setUninstallTarget(null)
    } catch (err) {
      toast.add({
        title: "卸载失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setCardPending(plugin.id, false)
    }
  }

  async function handleCopyText(text: string, isRootDir = false) {
    try {
      await copyTextToClipboard(text)
      if (isRootDir) {
        setCopiedDir(true)
        window.setTimeout(() => setCopiedDir(false), 1800)
      }
      toast.add({ title: "已复制到剪贴板", type: "success" })
    } catch {
      toast.add({ title: "复制失败", type: "error" })
    }
  }

  function openAddDialog(tab: AddPluginInitialTab) {
    if (plugins.length >= maxPlugins) {
      toast.add({
        title: `已达插件数量上限（${maxPlugins} 个）`,
        description: "请先卸载闲置插件后再添加。",
        type: "info",
      })
      return
    }
    setAddInitialTab(tab)
    setAddDialogOpen(true)
  }

  const issueCount = plugins.filter(isPluginIssueFlagged).length
  const updatableCount = plugins.filter(hasPluginUpdate).length

  const normalizedQuery = useCatalogQuery(query).trim().toLowerCase()
  const filteredPlugins = React.useMemo(() => {
    return plugins.filter((p) => {
      if (onlyIssues && !isPluginIssueFlagged(p)) return false
      if (capFilter === "panels" && (p.capabilities?.panels?.length ?? 0) === 0) return false
      if (capFilter === "fileViewers" && (p.capabilities?.fileViewers?.length ?? 0) === 0) return false
      if (capFilter === "commands" && (p.capabilities?.commands?.length ?? 0) === 0) return false
      if (capFilter === "updatable" && !hasPluginUpdate(p)) return false
      if (!normalizedQuery) return true
      return (
        (p.name || "").toLowerCase().includes(normalizedQuery) ||
        p.id.toLowerCase().includes(normalizedQuery) ||
        (p.description || "").toLowerCase().includes(normalizedQuery)
      )
    })
  }, [plugins, onlyIssues, capFilter, normalizedQuery])

  const logsPlugin = logsPluginId ? plugins.find((p) => p.id === logsPluginId) ?? null : null
  const auditPlugin = auditPluginId ? plugins.find((p) => p.id === auditPluginId) ?? null : null

  const actionButtons = (
    <div className="flex items-center gap-2">
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={checkingAllUpdates || rescanning || loading}
        onClick={() => void handleCheckAllUpdates()}
      >
        {checkingAllUpdates ? (
          <Spinner data-icon="inline-start" />
        ) : (
          <ArrowUpCircleIcon data-icon="inline-start" />
        )}
        检查更新
      </Button>

      <Button
        type="button"
        size="icon-sm"
        aria-label="重新扫描"
        variant="ghost"
        disabled={rescanning || checkingAllUpdates || loading}
        onClick={() => void handleRescan()}
      >
        {rescanning ? (
          <Spinner data-icon="inline-start" />
        ) : (
          <RefreshCwIcon data-icon="inline-start" />
        )}
      </Button>

      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button type="button" size="sm">
              <PlusIcon data-icon="inline-start" />
              添加插件
              <ChevronDownIcon data-icon="inline-end" className="size-3.5 opacity-80" />
            </Button>
          }
        />
        <DropdownMenuContent align="end" className="min-w-36">
          <DropdownMenuItem onClick={() => openAddDialog("git")}>
            <GitBranchIcon />
            从 Git 安装
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => openAddDialog("local")}>
            <FolderInputIcon />
            本地导入
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => openAddDialog("scaffold")}>
            <Code2Icon />
            开发者模式
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="更多操作"><EllipsisIcon /></Button>} />
        <DropdownMenuContent align="end">
          <DropdownMenuItem disabled={!pluginsDir} onClick={() => void handleCopyText(pluginsDir, true)}>
            {copiedDir ? <CheckIcon /> : <CopyIcon />}复制插件目录
          </DropdownMenuItem>
          {onOpenSkills && <DropdownMenuItem onClick={onOpenSkills}>前往技能中心</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )

  return (
    <div className="space-y-3">
      {!embedded && <h2 className="text-sm font-semibold">插件</h2>}
      <div className="tonal-surface flex flex-wrap items-center gap-2 rounded-xl p-3">
        <CatalogSearch value={query} onChange={setQuery} placeholder="筛选插件…" />
        <div className="mr-auto flex flex-wrap items-center gap-1 [&_button]:h-7 [&_button]:rounded-full">
          {(
                [
                  { id: "all", label: "全部" },
                  { id: "panels", label: "面板" },
                  { id: "fileViewers", label: "文件打开" },
                  { id: "commands", label: "命令" },
                ] as const
              ).map((item) => (
                <Button
                  key={item.id}
                  type="button"
                  size="xs"
                  variant={capFilter === item.id ? "default" : "secondary"}
                  onClick={() => setCapFilter(item.id)}
                >
                  {item.label}
                </Button>
              ))}
              {updatableCount > 0 && (
                <Button
                  type="button"
                  size="xs"
                  variant={capFilter === "updatable" ? "default" : "secondary"}
                  onClick={() =>
                    setCapFilter((prev) => (prev === "updatable" ? "all" : "updatable"))
                  }
                >
                  有更新 ({updatableCount})
                </Button>
              )}
{issueCount > 0 && (
              <Button
                type="button"
                size="xs"
                variant={onlyIssues ? "destructive" : "secondary"}
                onClick={() => setOnlyIssues((prev) => !prev)}
                className="gap-1"
              >
                <AlertTriangleIcon className="size-3" />
                <span>{`仅看异常 (${issueCount})`}</span>
              </Button>
            )}

        </div>
        {actionButtons}
      </div>

      {loading ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
        </div>
      ) : plugins.length === 0 ? (
        <Empty className="border-0 tonal-surface py-12">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <PuzzleIcon />
            </EmptyMedia>
            <EmptyTitle>还没有安装插件</EmptyTitle>
          </EmptyHeader>
          <EmptyContent className="flex-row flex-wrap justify-center gap-2">
            {onSwitchToMarket && (
              <Button type="button" size="sm" onClick={onSwitchToMarket}>
                逛逛发现市场
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant={onSwitchToMarket ? "secondary" : "default"}
              onClick={() => openAddDialog("git")}
            >
              从 Git 安装
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => openAddDialog("scaffold")}
            >
              开发者模式
            </Button>
          </EmptyContent>
        </Empty>
      ) : filteredPlugins.length === 0 ? (
        <Empty className="tonal-surface border-0 rounded-xl px-4 py-10 text-center text-xs text-muted-foreground">
          没有符合当前筛选条件的插件
        </Empty>
      ) : (
        <div className={catalogGrid}>
          {filteredPlugins.map((plugin) => (
            <PluginCard
              key={plugin.id}
              plugin={plugin}
              pluginsDir={pluginsDir}
              pending={Boolean(pendingIds[plugin.id])}
              highlighted={highlightedId === plugin.id}
              migrationHintDismissed={dismissedMigrateIds.has(plugin.id)}
              onToggleEnabled={handleToggleEnabled}
              onOpenSettings={(target, fromEnableIntent = false) =>
                setSettingsTarget({ plugin: target, enableAfterSave: fromEnableIntent })
              }
              onOpenLogs={(target) => setLogsPluginId(target.id)}
              onOpenAudit={(target) => setAuditPluginId(target.id)}
              onResetCircuit={(target) => void handleResetCircuit(target)}
              onCheckUpdate={(target) => void handleCheckPluginUpdate(target)}
              onUpdatePlugin={(target) => void handleUpdatePlugin(target)}
              onRollbackPlugin={(target) => setRollbackTarget(target)}
              onRequestMigrate={(target) => void handleOpenMigrateDialog(target)}
              onDismissMigrationHint={handleDismissMigrationHint}
              onEnableRecommendedSkill={(target, rec) =>
                void handleEnableRecommendedSkill(target, rec)
              }
              onReviewPermissions={(target) => setPermTarget(target)}
              onCopyPath={(text) => void handleCopyText(text)}
              onRequestUninstall={setUninstallTarget}
            />
          ))}
        </div>
      )}

      {/* 弹窗与抽屉集合 */}
      <PluginAddDialog
        open={addDialogOpen}
        initialTab={addInitialTab}
        pluginsDir={pluginsDir}
        existingPluginIds={plugins.map((p) => p.id)}
        onOpenChange={setAddDialogOpen}
        onInstalled={(installed) => {
          if (installed) {
            upsertPlugin(installed)
            setHighlightedId(installed.id)
            window.setTimeout(() => setHighlightedId(""), 3500)
          } else {
            void loadPlugins(true)
          }
        }}
        onRescanned={(nextPlugins) => {
          applyListResponse({ plugins: nextPlugins })
        }}
      />

      <PluginSettingsDialog
        plugin={settingsTarget?.plugin ?? null}
        enableAfterSave={settingsTarget?.enableAfterSave ?? false}
        onOpenChange={(open) => {
          if (!open) setSettingsTarget(null)
        }}
        onSaved={handleSettingsSaved}
      />

      <PluginLogsDialog
        plugin={logsPlugin}
        refreshing={rescanning}
        resetting={logsPlugin ? Boolean(pendingIds[logsPlugin.id]) : false}
        onOpenChange={(open) => {
          if (!open) setLogsPluginId(null)
        }}
        onRefresh={() => void loadPlugins(true)}
        onResetCircuit={(target) => void handleResetCircuit(target)}
      />

      <PluginAuditDialog
        plugin={auditPlugin}
        onOpenChange={(open) => {
          if (!open) setAuditPluginId(null)
        }}
      />

      <PluginPermissionAlertDialog
        plugin={permTarget}
        pending={permTarget ? Boolean(pendingIds[permTarget.id]) : false}
        onOpenChange={(open) => {
          if (!open) setPermTarget(null)
        }}
        onConfirm={handleConfirmPermissions}
        onRollback={(target) => handleConfirmRollback(target)}
      />

      <PluginRollbackAlertDialog
        plugin={rollbackTarget}
        pending={rollbackTarget ? Boolean(pendingIds[rollbackTarget.id]) : false}
        onOpenChange={(open) => {
          if (!open) setRollbackTarget(null)
        }}
        onConfirm={handleConfirmRollback}
      />

      <PluginMigrateAlertDialog
        plugin={migrateTarget}
        conflictStrategy={migrateStrategy}
        hasConflict={migrateHasConflict}
        pending={migrateTarget ? Boolean(pendingIds[migrateTarget.id]) : false}
        onStrategyChange={setMigrateStrategy}
        onOpenChange={(open) => {
          if (!open) setMigrateTarget(null)
        }}
        onConfirm={handleConfirmMigrate}
      />

      <PluginUninstallAlertDialog
        plugin={uninstallTarget}
        pluginsDir={pluginsDir}
        pending={uninstallTarget ? Boolean(pendingIds[uninstallTarget.id]) : false}
        onOpenChange={(open) => {
          if (!open) setUninstallTarget(null)
        }}
        onConfirm={handleConfirmUninstall}
      />
    </div>
  )
}
