import { SidebarTrigger } from "@/components/ui/sidebar"
import { Empty } from "@/components/ui/empty"
import * as React from "react"
import {
  AlertTriangleIcon,
  BotIcon,
  BrainCircuitIcon,
  CheckCircle2Icon,
  ChevronRightIcon,
  DatabaseIcon,
  ExternalLinkIcon,
  FolderGit2Icon,
  InboxIcon,
  LayersIcon,
  MoreHorizontalIcon,
  PinIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SearchIcon,
  SettingsIcon,
  Trash2Icon,
  UserIcon,
  UsersIcon,
} from "lucide-react"

import { resolveMemoryTab } from "@/lib/memory-mode"
import { MemorySyncDialog } from "@/components/memory-governance/memory-sync-dialog"
import { exportRule, RuleImport, type RuleDraft } from "@/components/memory-governance/memory-rule-markdown"
import { MemoryApprovalInbox } from "@/components/memory-governance/memory-approval-inbox"
import { MemoryCreateDialog } from "@/components/memory-governance/memory-create-dialog"
import { MemoryDreamView } from "@/components/memory-governance/memory-dream-view"
import {
  MemoryApplicabilityBadge,
  MemoryKindBadge,
  MemoryPinnedBadge,
  MemoryScopeBadge,
  MemoryStatusBadge,
  formatMemoryCountdown,
  formatMemoryRelativeTime,
} from "@/components/memory-governance/memory-domain-badge"
import { GatewayApiError } from "@/lib/gateway-api"
import { MemoryEntryDrawer } from "@/components/memory-governance/memory-entry-drawer"
import { MemoryRepoMapPanel } from "@/components/memory-governance/memory-repo-map-panel"
import { MemoryStaleConflictView } from "@/components/memory-governance/memory-stale-conflict-view"
import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { toast } from "@/components/ui/toast"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useI18n } from "@/lib/i18n"
import {
  computeMemoryAdoptionRate,
  consumePendingMemoryJump,
  formatMemoryExposureAdoption,
  memoryV2Api,
  notifyMemoryBadgeSync,
  subscribeMemoryJump,
  type LegacyMigrationPreview,
  type MemoryEntrySummary,
  type MemoryGovernanceStatusResponse,
  type MemoryJumpIntent,
  type MemoryScope,
} from "@/lib/memory-api"
import { cn } from "@/lib/utils"

type DomainFilter = "all" | "project" | "group" | "bot" | "user"

const ENTRY_STATUS_ITEMS: Record<"active" | "pinned" | "stale" | "all", string> = {
  active: "仅生效中",
  pinned: "仅置顶规则",
  stale: "代码变更",
  all: "全部状态",
}

const ENTRY_SORT_ITEMS: Record<"updated_desc" | "reads_desc" | "hits_desc" | "relevance", string> = {
  updated_desc: "最近更新",
  reads_desc: "采纳最多",
  hits_desc: "曝光最多",
  relevance: "相关度优先",
}

export function MemoryView() {
  const { isEnglish } = useI18n()
  const [status, setStatus] = React.useState<MemoryGovernanceStatusResponse | null>(null)
  const [statusFailed, setStatusFailed] = React.useState(false)
  const [probing, setProbing] = React.useState(false)
  const [usageScope, setUsageScope] = React.useState<"today" | "lifetime">("today")
  const mode = status ? status.engineMode ?? "local_managed" : undefined
  const native = mode === "openviking_native"
  const local = mode === "local_managed"
  const offline = native && status?.health !== "healthy"
  const [syncOpen, setSyncOpen] = React.useState(false)
  const [draft, setDraft] = React.useState<RuleDraft>()
  const [requestedTab, setActiveTab] = React.useState("entries")
  const activeTab = resolveMemoryTab(requestedTab, mode)
  const rules = activeTab === "pinned"
  const [domainFilterState, setDomainFilter] = React.useState<DomainFilter>("all")
  const domainFilter = rules || requestedTab !== activeTab ? "all" : domainFilterState
  React.useEffect(() => { if (!native) setSyncOpen(false) }, [native])
  const statusVersion = React.useRef(0)
  const entriesRequest = React.useRef<AbortController | null>(null)

  React.useEffect(() => {
    function readTab() {
      const hash = window.location.hash
      const tab = new URLSearchParams(hash.split("?")[1] ?? "").get("tab") ||
        hash.match(/^#memory\/([^?]+)/)?.[1] || new URLSearchParams(window.location.search).get("tab")
      if (tab) setActiveTab(tab)
    }
    readTab()
    window.addEventListener("hashchange", readTab)
    return () => window.removeEventListener("hashchange", readTab)
  }, [])

  React.useEffect(() => {
    if (!mode || requestedTab === activeTab) return
    setDomainFilter("all")
    setActiveTab("entries")
    const url = new URL(window.location.href)
    if (url.hash.startsWith("#memory")) url.hash = "memory"
    url.searchParams.delete("tab")
    window.history.replaceState(window.history.state, "", url)
  }, [mode, requestedTab, activeTab])

  const [selectedProjectId, setSelectedProjectId] = React.useState<string>("")
  const [selectedGroupId, setSelectedGroupId] = React.useState<string>("")
  const [selectedBotId, setSelectedBotId] = React.useState<string>("")
  const [botSubScope, setBotSubScope] = React.useState<"project" | "global">("project")

  const [queryInput, setQueryInput] = React.useState("")
  const [debouncedQuery, setDebouncedQuery] = React.useState("")
  const [sortBy, setSortBy] = React.useState<"updated_desc" | "hits_desc" | "reads_desc" | "relevance">(
    "updated_desc",
  )
  const [entryStatusFilter, setEntryStatusFilter] = React.useState<"active" | "pinned" | "stale" | "all">(
    "active",
  )

  const [entries, setEntries] = React.useState<MemoryEntrySummary[]>([])
  const [entriesCursor, setEntriesCursor] = React.useState<string | null>(null)
  const [entriesTotal, setEntriesTotal] = React.useState(0)
  const [searchMode, setSearchMode] = React.useState<"semantic" | "keyword">("keyword")
  const [entriesLoading, setEntriesLoading] = React.useState(false)
  const [entriesLoadingMore, setEntriesLoadingMore] = React.useState(false)

  const [trashItems, setTrashItems] = React.useState<MemoryEntrySummary[]>([])
  const [trashCursor, setTrashCursor] = React.useState<string | null>(null)
  const [trashLoading, setTrashLoading] = React.useState(false)

  const [refreshTick, setRefreshTick] = React.useState(0)
  const [highlightProposalId, setHighlightProposalId] = React.useState<string | undefined>(undefined)

  const [drawerEntry, setDrawerEntry] = React.useState<MemoryEntrySummary | null>(null)
  const [drawerOpen, setDrawerOpen] = React.useState(false)
  const [createOpen, setCreateOpen] = React.useState(false)

  const [purgeAllConfirmOpen, setPurgeAllConfirmOpen] = React.useState(false)
  const [permDeleteTarget, setPermDeleteTarget] = React.useState<MemoryEntrySummary | null>(null)
  const [permDeleteClearFingerprint, setPermDeleteClearFingerprint] = React.useState(false)
  const [trashBusy, setTrashBusy] = React.useState(false)

  const [migrationPreview, setMigrationPreview] = React.useState<LegacyMigrationPreview | null>(null)
  const [migrating, setMigrating] = React.useState(false)

  const botItems = React.useMemo(() => {
    const map: Record<string, string> = {}
    for (const b of status?.facets.bots ?? []) {
      map[b.botId] = b.name
    }
    return map
  }, [status?.facets.bots])

  const loadStatus = React.useCallback(async (background = false) => {
    const version = ++statusVersion.current
    try {
      const next = await memoryV2Api.getStatus()
      if (version !== statusVersion.current) return
      setStatusFailed(false)
      setStatus(next)
      notifyMemoryBadgeSync(next.engineMode === "openviking_native" ? 0 : next.counts.pendingApprovals)
      if (next.facets.projects.length > 0) {
        setSelectedProjectId((prev) => prev || next.facets.projects[0].projectId)
      }
      if (next.facets.groups.length > 0) {
        setSelectedGroupId((prev) => prev || next.facets.groups[0].groupId)
      }
      if (next.facets.bots.length > 0) {
        setSelectedBotId((prev) => prev || next.facets.bots[0].botId)
      }
    } catch (error) {
      if (background || version !== statusVersion.current) return
      setStatusFailed(true)
      toast.add({
        title: "读取记忆状态失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
    }
  }, [])

  const refreshAll = React.useCallback(() => {
    void loadStatus().then(() => setRefreshTick(t => t + 1))
  }, [loadStatus])

  React.useEffect(() => {
    const generation = statusVersion
    void loadStatus()
    const update = () => { if (!document.hidden) void loadStatus(true) }
    window.addEventListener("focus", update)
    const timer = window.setInterval(update, 30000)
    return () => {
      window.removeEventListener("focus", update)
      window.clearInterval(timer)
      generation.current++
    }
  }, [loadStatus])

  // 搜索词 280ms 防抖
  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(queryInput.trim())
    }, 280)
    return () => window.clearTimeout(timer)
  }, [queryInput])

  // 处理来自对话胶囊或 Trace 的跨页跳转意图
  const applyJumpIntent = React.useCallback(async (intent: MemoryJumpIntent) => {
    if (intent.tab) {
      setActiveTab(intent.tab)
    }
    if (intent.proposalId) {
      setActiveTab("inbox")
      setHighlightProposalId(intent.proposalId)
    }
    if (intent.entryId) {
      setActiveTab("entries")
      try {
        const res = await memoryV2Api.getEntryContent(intent.entryId, "overview")
        // 同步查列表或构建基础 summary 打开抽屉
        const list = await memoryV2Api.listEntries({ scope: "all", status: "all", limit: 50 })
        const matched = list.items.find((item) => item.id === intent.entryId)
        if (matched) {
          setDrawerEntry(matched)
          setDrawerOpen(true)
        } else {
          setDrawerEntry({
            id: res.id,
            uri: res.uri,
            version: res.version,
            title: res.uri.split("/").pop() || "记忆详情",
            scope: "project",
            kind: "experience",
            tier: "L2_EXPERIENCE",
            status: "active",
            pinned: false,
            abstract: res.content.slice(0, 180),
            relatedPaths: [],
            hitCount: 0,
            readCount: 0,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          })
          setDrawerOpen(true)
        }
      } catch {
        // 忽略无法定位的已清理条目
      }
    }
  }, [])

  React.useEffect(() => {
    const pending = consumePendingMemoryJump()
    if (pending) {
      void applyJumpIntent(pending)
    }
    return subscribeMemoryJump((intent) => {
      void applyJumpIntent(intent)
    })
  }, [applyJumpIntent])

  // 加载四域记忆列表
  const loadEntries = React.useCallback(
    async (cursor?: string, append = false) => {
      entriesRequest.current?.abort()
      const controller = new AbortController()
      entriesRequest.current = controller
      if (append) {
        setEntriesLoadingMore(true)
      } else {
        setEntriesLoading(true)
      }
      try {
        let scopeParam: MemoryScope | "all" = "all"
        if (domainFilter === "project") scopeParam = "project"
        else if (domainFilter === "group") scopeParam = "group"
        else if (domainFilter === "bot") {
          scopeParam = botSubScope === "global" ? "bot_global" : "bot_project"
        } else if (domainFilter === "user") scopeParam = "user"

        const res = await memoryV2Api.listEntries({
          scope: scopeParam,
          projectId:
            domainFilter === "project" || (domainFilter === "bot" && botSubScope === "project")
              ? selectedProjectId || undefined
              : undefined,
          groupId: domainFilter === "group" ? selectedGroupId || undefined : undefined,
          botId: domainFilter === "bot" ? selectedBotId || undefined : undefined,
          botSubScope: domainFilter === "bot" ? botSubScope : undefined,
          status: rules ? "pinned" : native ? "active" : entryStatusFilter,
          query: debouncedQuery || undefined,
          sort: sortBy,
          cursor,
          limit: 30,
        }, controller.signal)
        if (controller.signal.aborted) return
        setEntries((prev) => (append ? [...prev, ...res.items] : res.items))
        setEntriesCursor(res.nextCursor)
        setEntriesTotal(res.totalEstimate)
        setSearchMode(res.effectiveSearchMode)
      } catch (error) {
        if (controller.signal.aborted) return
        toast.add({
          title: "加载记忆列表失败",
          description: error instanceof Error ? error.message : String(error),
          type: "error",
        })
      } finally {
        if (!controller.signal.aborted) {
          setEntriesLoading(false)
          setEntriesLoadingMore(false)
        }
      }
    },
    [
      botSubScope,
      debouncedQuery,
      domainFilter,
      entryStatusFilter,
      native,
      rules,
      selectedBotId,
      selectedGroupId,
      selectedProjectId,
      sortBy,
    ],
  )

  React.useEffect(() => {
    if (mode && (activeTab === "entries" || rules)) {
      setEntries([])
      setEntriesCursor(null)
      void loadEntries()
    }
    return () => entriesRequest.current?.abort()
  }, [mode, activeTab, rules, loadEntries, refreshTick])

  const trashRequest = React.useRef<AbortController | null>(null)
  const loadTrash = React.useCallback(async (cursor?: string, append = false) => {
    trashRequest.current?.abort()
    const controller = new AbortController()
    trashRequest.current = controller
    if (!append) setTrashLoading(true)
    try {
      const res = await memoryV2Api.listEntries({
        scope: "all",
        status: "forgotten",
        cursor,
        limit: 30,
      }, controller.signal)
      if (controller.signal.aborted) return
      setTrashItems((prev) => (append ? [...prev, ...res.items] : res.items))
      setTrashCursor(res.nextCursor)
    } catch (error) {
      if (controller.signal.aborted) return
      toast.add({
        title: "加载回收站失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
    } finally {
      if (!controller.signal.aborted) setTrashLoading(false)
    }
  }, [])

  React.useEffect(() => {
    if (activeTab === "trash") {
      void loadTrash()
    }
    return () => trashRequest.current?.abort()
  }, [activeTab, loadTrash, refreshTick])

  const handleProbeHealth = async () => {
    setProbing(true)
    const version = ++statusVersion.current
    try {
      const next = await memoryV2Api.probeHealth()
      if (version !== statusVersion.current) return
      setStatusFailed(false)
      setStatus(next)
      notifyMemoryBadgeSync(next.engineMode === "openviking_native" ? 0 : next.counts.pendingApprovals)
      toast.add({
        title: next.health === "healthy" ? "记忆引擎已恢复连接" : "OpenViking 暂不可用",
        type: next.health === "healthy" ? "success" : "warning",
      })
    } catch (error) {
      toast.add({
        title: "连接检测失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
    } finally {
      setProbing(false)
    }
  }

  const handlePreviewMigration = async () => {
    try {
      const preview = await memoryV2Api.previewLegacyMigration()
      setMigrationPreview(preview)
    } catch (error) {
      toast.add({
        title: "检查历史记忆失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
    }
  }

  const handleRunMigration = async () => {
    setMigrating(true)
    try {
      const res = await memoryV2Api.runLegacyMigration()
      toast.add({
        title: "历史记忆导入完成",
        description: `已导入 ${res.importedCount} 条，跳过重复 ${res.skippedDuplicateCount} 条，脱敏敏感项 ${res.redactedSecretCount} 处。`,
        type: "success",
      })
      setMigrationPreview(null)
      refreshAll()
    } catch (error) {
      toast.add({
        title: "导入历史记忆失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
    } finally {
      setMigrating(false)
    }
  }

  const handleQuickPin = async (entry: MemoryEntrySummary) => {
    try {
      const res = await memoryV2Api.pinEntry(entry.id, !entry.pinned, entry.version)
      setEntries((prev) => prev.map((item) => (item.id === entry.id ? res.entry : item)))
      refreshAll()
      toast.add({
        title: res.entry.pinned ? "已设为置顶" : "已取消置顶",
        type: "success",
      })
    } catch (error) {
      if (error instanceof GatewayApiError && error.status === 409) {
        refreshAll()
        toast.add({
          title: "条目版本已变更",
          description: "列表已自动刷新，请确认最新状态后再试。",
          type: "warning",
        })
        return
      }
      toast.add({
        title: "置顶操作失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
    }
  }

  const handleQuickForget = async (entry: MemoryEntrySummary) => {
    try {
      await memoryV2Api.forgetEntry(entry.id, {
        version: entry.version,
        confirmPinned: entry.pinned ? true : undefined,
      })
      setEntries((prev) => prev.filter((item) => item.id !== entry.id))
      refreshAll()
      toast.add({
        title: native ? "已遗忘" : "已遗忘并移入回收站",
        description: `「${entry.title}」将保留 30 天。`,
        type: "info",
        timeout: 8000,
        actionProps: native ? undefined : {
          children: (
            <span className="inline-flex items-center gap-1">
              <RotateCcwIcon className="size-3" />
              撤销
            </span>
          ),
          onClick: () => {
            void memoryV2Api.restoreEntry(entry.id).then(() => {
              refreshAll()
            })
          },
        },
      })
    } catch (error) {
      if (error instanceof GatewayApiError && error.status === 409) {
        refreshAll()
        toast.add({
          title: "条目版本已变更",
          description: "列表已自动刷新，请确认最新状态后再试。",
          type: "warning",
        })
        return
      }
      toast.add({
        title: "遗忘失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
    }
  }

  const handleRestoreTrash = async (entry: MemoryEntrySummary) => {
    setTrashBusy(true)
    try {
      await memoryV2Api.restoreEntry(entry.id)
      setTrashItems((prev) => prev.filter((item) => item.id !== entry.id))
      void loadStatus()
      toast.add({ title: `已恢复「${entry.title}」`, type: "success" })
    } catch (error) {
      toast.add({
        title: "恢复失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
    } finally {
      setTrashBusy(false)
    }
  }

  const handleConfirmPermDelete = async () => {
    if (!permDeleteTarget) return
    setTrashBusy(true)
    try {
      await memoryV2Api.permanentDeleteEntry(permDeleteTarget.id, permDeleteClearFingerprint)
      setTrashItems((prev) => prev.filter((item) => item.id !== permDeleteTarget.id))
      setPermDeleteTarget(null)
      setPermDeleteClearFingerprint(false)
      void loadStatus()
      toast.add({ title: "已彻底清除记忆", type: "info" })
    } catch (error) {
      toast.add({
        title: "彻底删除失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
    } finally {
      setTrashBusy(false)
    }
  }

  const handlePurgeTrash = async (mode: "expired_only" | "all") => {
    setTrashBusy(true)
    try {
      const res = await memoryV2Api.purgeTrash(mode, mode === "all")
      setPurgeAllConfirmOpen(false)
      refreshAll()
      toast.add({
        title:
          res.purgedIds.length > 0
            ? `已清理 ${res.purgedIds.length} 条回收站记忆`
            : "没有需要清理的过期条目",
        type: "info",
      })
    } catch (error) {
      toast.add({
        title: "清理回收站失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
    } finally {
      setTrashBusy(false)
    }
  }

  const staleAndConflictCount =
    (status?.counts.stale ?? 0) + (status?.counts.conflicts ?? 0)
  const pendingApprovalCount = status?.counts.pendingApprovals ?? 0
  const trashCount = status?.counts.trash ?? 0

  const defaultCreateScope: MemoryScope =
    domainFilter === "project"
      ? "project"
      : domainFilter === "group"
        ? "group"
        : domainFilter === "bot"
          ? botSubScope === "global"
            ? "bot_global"
            : "bot_project"
          : domainFilter === "user"
            ? "user"
            : "project"

  const activeProjectMeta = status?.facets.projects.find((p) => p.projectId === selectedProjectId)

  return (
    <div className="h-full min-h-0 flex flex-col md:flex-row bg-background tonal-form">
      {/* 左侧治理导航栏（桌面端 256px） */}
      <aside className="hidden md:flex md:w-64 md:flex-col shrink-0 bg-card p-3 gap-4 overflow-y-auto">
        <div className="space-y-2">
          <Button className="w-full justify-start" size="sm" disabled={!mode || (offline && !rules)} onClick={() => setCreateOpen(true)}>
            <PlusIcon className="size-4" />
            新建记忆
          </Button>
        </div>

        {local && (
          <div className="space-y-1">
            <div className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">待处理队列</div>
            <RailItem
              active={activeTab === "inbox"}
              icon={InboxIcon}
              label="待审晋升"
              badge={pendingApprovalCount > 0 ? pendingApprovalCount : undefined}
              badgeVariant="destructive"
              onClick={() => setActiveTab("inbox")}
            />
            <RailItem
              active={activeTab === "stale_conflicts"}
              icon={AlertTriangleIcon}
              label="冲突与过期"
              badge={staleAndConflictCount > 0 ? staleAndConflictCount : undefined}
              badgeVariant="warning"
              onClick={() => setActiveTab("stale_conflicts")}
            />
          </div>
        )}
        <div className="space-y-1">
          <div className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">四域知识库</div>
          <RailItem
            active={activeTab === "entries" && domainFilter === "all"}
            icon={BrainCircuitIcon}
            label={native ? "全部记忆" : "全部生效记忆"}
            badge={status?.counts.active}
            onClick={() => {
              setActiveTab("entries")
              setDomainFilter("all")
            }}
          />
          {native && <RailItem active={rules} icon={PinIcon} label="置顶规则" badge={status?.counts.pinned} onClick={() => setActiveTab("pinned")} />}
          <RailItem
            active={activeTab === "entries" && domainFilter === "project"}
            icon={FolderGit2Icon}
            label="项目共享"
            onClick={() => {
              setActiveTab("entries")
              setDomainFilter("project")
            }}
          />
          {activeTab === "entries" &&
            domainFilter === "project" &&
            (status?.facets.projects.length ?? 0) > 0 && (
              <div className="pl-6 space-y-0.5 py-0.5">
                {status?.facets.projects.map((p) => (
                  <button
                    key={p.projectId}
                    type="button"
                    onClick={() => setSelectedProjectId(p.projectId)}
                    className={cn(
                      "w-full text-left rounded-md px-2 py-1 text-xs flex items-center justify-between gap-1 transition-colors",
                      selectedProjectId === p.projectId
                        ? "bg-accent text-accent-foreground font-medium"
                        : "text-muted-foreground hover:bg-muted/60",
                    )}
                  >
                    <span className="truncate">{p.name}</span>
                    <span className="text-[11px] tabular-nums shrink-0">{p.activeCount}</span>
                  </button>
                ))}
              </div>
            )}

          <RailItem
            active={activeTab === "entries" && domainFilter === "group"}
            icon={UsersIcon}
            label="协作群"
            onClick={() => {
              setActiveTab("entries")
              setDomainFilter("group")
            }}
          />
          {activeTab === "entries" &&
            domainFilter === "group" &&
            (status?.facets.groups.length ?? 0) > 0 && (
              <div className="pl-6 space-y-0.5 py-0.5">
                {status?.facets.groups.map((g) => (
                  <button
                    key={g.groupId}
                    type="button"
                    onClick={() => setSelectedGroupId(g.groupId)}
                    className={cn(
                      "w-full text-left rounded-md px-2 py-1 text-xs flex items-center justify-between gap-1 transition-colors",
                      selectedGroupId === g.groupId
                        ? "bg-accent text-accent-foreground font-medium"
                        : "text-muted-foreground hover:bg-muted/60",
                    )}
                  >
                    <span className="truncate">{g.name}</span>
                    <span className="text-[11px] tabular-nums shrink-0">{g.activeCount}</span>
                  </button>
                ))}
              </div>
            )}

          <RailItem
            active={activeTab === "entries" && domainFilter === "bot"}
            icon={BotIcon}
            label="智能体个人经验"
            onClick={() => {
              setActiveTab("entries")
              setDomainFilter("bot")
            }}
          />
          {activeTab === "entries" &&
            domainFilter === "bot" &&
            (status?.facets.bots.length ?? 0) > 0 && (
              <div className="pl-6 space-y-0.5 py-0.5">
                {status?.facets.bots.map((b) => (
                  <button
                    key={b.botId}
                    type="button"
                    onClick={() => setSelectedBotId(b.botId)}
                    className={cn(
                      "w-full text-left rounded-md px-2 py-1 text-xs flex items-center justify-between gap-1 transition-colors",
                      selectedBotId === b.botId
                        ? "bg-accent text-accent-foreground font-medium"
                        : "text-muted-foreground hover:bg-muted/60",
                    )}
                  >
                    <span className="truncate">{b.name}</span>
                    <span className="text-[11px] tabular-nums shrink-0">
                      {b.projectCount + b.globalCount}
                    </span>
                  </button>
                ))}
              </div>
            )}

          <RailItem
            active={activeTab === "entries" && domainFilter === "user"}
            icon={UserIcon}
            label="用户全局偏好"
            onClick={() => {
              setActiveTab("entries")
              setDomainFilter("user")
            }}
          />
        </div>

        {local && (
          <div className="space-y-1 mt-auto pt-2 border-t">
            <RailItem
              active={activeTab === "dream"}
              icon={LayersIcon}
              label="记忆整理"
              onClick={() => setActiveTab("dream")}
            />
            <RailItem
              active={activeTab === "trash"}
              icon={Trash2Icon}
              label="回收站"
              badge={trashCount > 0 ? trashCount : undefined}
              onClick={() => setActiveTab("trash")}
            />
          </div>
        )}
      </aside>

      {/* 右侧主内容区 */}
      <main className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
        {/* 顶部标题与引擎连接指示 */}
        <header className="flex min-h-[52px] shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border/60 px-4 py-2 md:px-6">
          <div className="flex items-center gap-2">
            <SidebarTrigger className="-ml-1 md:hidden" />
            <h1 className="text-base font-semibold leading-[1.35] tracking-[-0.01em] text-foreground">记忆中心</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!status && statusFailed ? (
              <Badge variant="warning">读取记忆状态失败</Badge>
            ) : !status ? (
              <Spinner />
            ) : native && !offline ? (
              <div className="inline-flex items-center gap-2 rounded-full bg-success-soft/50 px-2.5 py-1 text-xs text-success-foreground">
                <span className="size-1.5 rounded-full bg-success" aria-hidden="true" />
                <span>OpenViking</span>
                {status?.studioUrl && /^https?:\/\//i.test(status.studioUrl) && (
                  <a
                    href={status.studioUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-0.5 underline underline-offset-2 font-medium ml-1"
                  >
                    Studio
                    <ExternalLinkIcon className="size-3" />
                  </a>
                )}
              </div>
            ) : offline ? (
              <Badge variant="warning" className="gap-1.5 py-1 px-2.5 rounded-full">
                <span className="size-1.5 rounded-full bg-warning" aria-hidden="true" />
                <span>OpenViking 暂不可用</span>
              </Badge>
            ) : (
              <Badge variant="secondary" className="gap-1.5 py-1 px-2.5 rounded-full">
                <DatabaseIcon className="size-3" />
                <span>本地记忆</span>
              </Badge>
            )}
            <Button variant="ghost" size="icon-sm" aria-label="系统组件" onClick={() => { window.location.hash = "system/components" }}>
              <SettingsIcon />
            </Button>
            {native && (
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="更多" />}>
                  <MoreHorizontalIcon />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => setSyncOpen(true)}>导入本地记忆至 OpenViking</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="刷新记忆数据"
              onClick={() => refreshAll()}
            >
              <RefreshCwIcon className="size-4" />
            </Button>
          </div>
        </header>

        {/* 移动端顶部水平导航条 (<768px) */}
        <div className="md:hidden border-b border-border/60 bg-card px-3 py-2 flex items-center gap-1.5 overflow-x-auto shrink-0">
          <Button size="xs" disabled={!mode || (offline && !rules)} onClick={() => setCreateOpen(true)} className="shrink-0">
            <PlusIcon className="size-3.5" />
            新建记忆
          </Button>
          {local && (
            <>
              <MobilePill
                active={activeTab === "inbox"}
                label={`待审${pendingApprovalCount > 0 ? ` (${pendingApprovalCount})` : ""}`}
                onClick={() => setActiveTab("inbox")}
              />
              <MobilePill
                active={activeTab === "stale_conflicts"}
                label={`异常${staleAndConflictCount > 0 ? ` (${staleAndConflictCount})` : ""}`}
                onClick={() => setActiveTab("stale_conflicts")}
              />
            </>
          )}
          <MobilePill
            active={activeTab === "entries" && domainFilter === "all"}
            label={native ? "全部记忆" : "全部"}
            onClick={() => {
              setActiveTab("entries")
              setDomainFilter("all")
            }}
          />
          {native && <MobilePill active={rules} label="置顶规则" onClick={() => setActiveTab("pinned")} />}
          <MobilePill
            active={activeTab === "entries" && domainFilter === "project"}
            label="项目"
            onClick={() => {
              setActiveTab("entries")
              setDomainFilter("project")
            }}
          />
          <MobilePill
            active={activeTab === "entries" && domainFilter === "group"}
            label="协作群"
            onClick={() => {
              setActiveTab("entries")
              setDomainFilter("group")
            }}
          />
          <MobilePill
            active={activeTab === "entries" && domainFilter === "bot"}
            label="智能体"
            onClick={() => {
              setActiveTab("entries")
              setDomainFilter("bot")
            }}
          />
          <MobilePill
            active={activeTab === "entries" && domainFilter === "user"}
            label="偏好"
            onClick={() => {
              setActiveTab("entries")
              setDomainFilter("user")
            }}
          />
          {local && (
            <>
              <MobilePill
                active={activeTab === "dream"}
                label="记忆整理"
                onClick={() => setActiveTab("dream")}
              />
              <MobilePill
                active={activeTab === "trash"}
                label={`回收站${trashCount > 0 ? ` (${trashCount})` : ""}`}
                onClick={() => setActiveTab("trash")}
              />
            </>
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto">
          <div className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-5 space-y-4">
            {/* 引擎降级 / 未启用条件 Banner（healthy 态零横幅） */}
            {offline && status && (
              <div className="rounded-xl bg-warning-soft px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2 text-warning-foreground">
                  <AlertTriangleIcon className="size-4 shrink-0" />
                  <span>
                    <span>普通记忆暂时只读，置顶规则仍可编辑。</span>
                    {status.circuitCooldownRemainingMs > 0
                      ? `（预计 ${Math.ceil(status.circuitCooldownRemainingMs / 1000)} 秒后重试）`
                      : ""}
                  </span>
                </div>
                <Button
                  size="xs"
                  variant="secondary"
                  disabled={probing}
                  onClick={() => void handleProbeHealth()}
                >
                  {probing && <Spinner data-icon="inline-start" />}
                  立即重试
                </Button>
                <Button size="xs" variant="secondary" onClick={() => { window.location.hash = "system/components" }}>前往设置</Button>
              </div>
            )}

            {/* 历史记忆一次性导入横幅 */}
            {local && status?.legacyMigrationAvailable && (
              <div className="rounded-xl bg-info-soft/45 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-0.5">
                  <p className="font-medium text-foreground">发现尚未导入共治索引的历史记忆数据</p>
                  {migrationPreview ? (
                    isEnglish ? (
                      <p data-i18n-ignore="true" className="text-muted-foreground">
                        {migrationPreview.sqliteEntryCount} legacy entries,{" "}
                        {migrationPreview.botMemoryFilesCount} bot notes,{" "}
                        <strong>{migrationPreview.pendingCount}</strong> pending import.
                      </p>
                    ) : (
                      <p className="text-muted-foreground">
                        本地历史条目 {migrationPreview.sqliteEntryCount} 条、成员笔记{" "}
                        {migrationPreview.botMemoryFilesCount} 份，待导入{" "}
                        <strong>{migrationPreview.pendingCount}</strong> 条。
                      </p>
                    )
                  ) : (
                    <p className="text-muted-foreground">
                      可预览并一键迁入四域共治索引，导入过程会自动去重并脱敏敏感凭据。
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {!migrationPreview && (
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => void handlePreviewMigration()}
                    >
                      检查数量
                    </Button>
                  )}
                  <Button
                    size="xs"
                    disabled={migrating}
                    onClick={() => void handleRunMigration()}
                  >
                    {migrating && <Spinner data-icon="inline-start" />}
                    一键导入历史记忆
                  </Button>
                </div>
              </div>
            )}

            {/* 轻量运行用量与采纳统计条 */}
            {local && activeTab !== "dream" && status && (status.usageStats || typeof status.counts.totalReads === "number") && (() => {
              const u = status.usageStats
              const isLifetime = usageScope === "lifetime" && Boolean(u?.lifetime)
              const activeUsage = isLifetime && u?.lifetime ? u.lifetime : u
              const totalLookups = activeUsage
                ? activeUsage.findCalls + activeUsage.savedRequestsTotal
                : 0
              const saveRate =
                totalLookups > 0 && activeUsage
                  ? Math.round((activeUsage.savedRequestsTotal / totalLookups) * 100)
                  : 0
              const totalHits = status.counts.totalHits ?? 0
              const totalReads = status.counts.totalReads ?? 0
              const adoptionRate =
                status.counts.adoptionRate ?? computeMemoryAdoptionRate(totalHits, totalReads)
              const adoptionSubtext =
                totalHits > 0 && adoptionRate !== null
                  ? `曝光 ${totalHits} · ${adoptionRate}%`
                  : `曝光 ${totalHits}`
              return (
                <section
                  aria-label="记忆引擎今日用量与采纳"
                  className="flex flex-col gap-2"
                >
                  {u && (
                    <div className="flex items-center justify-between gap-2 px-0.5">
                      <span className="text-[11px] text-muted-foreground">
                        {isLifetime
                          ? `历史累计${u.lifetime?.trackedDays ? `（已记录 ${u.lifetime.trackedDays} 天）` : ""}`
                          : `今日统计 · ${u.dayKey}`}
                      </span>
                      <Tabs
                        value={usageScope}
                        onValueChange={(next) => {
                          if (next === "today" || next === "lifetime") setUsageScope(next)
                        }}
                      >
                        <TabsList aria-label="用量统计周期" className="h-7">
                          <TabsTrigger value="today" className="px-2 text-[11px]">
                            今日
                          </TabsTrigger>
                          <TabsTrigger value="lifetime" className="px-2 text-[11px]">
                            累计
                          </TabsTrigger>
                        </TabsList>
                      </Tabs>
                    </div>
                  )}
                  <div className="tonal-surface grid grid-cols-2 gap-2 rounded-xl p-2 sm:grid-cols-3 lg:grid-cols-5">
                    {activeUsage && (
                      <>
                        <div className="flex min-w-0 flex-col gap-0.5 px-2 py-1">
                          <span className="text-[11px] text-muted-foreground">
                            {isLifetime ? "累计检索" : "今日检索"}
                          </span>
                          <div className="flex flex-wrap items-baseline justify-between gap-2 tabular-nums">
                            <span className="text-sm font-semibold text-foreground">
                              {activeUsage.findCalls} 次
                            </span>
                            <span className="text-[11px] text-muted-foreground">
                              {activeUsage.findCalls > 0 ? `均 ${activeUsage.findAvgLatencyMs}ms` : "-"}
                            </span>
                          </div>
                        </div>
                        <div className="flex min-w-0 flex-col gap-0.5 px-2 py-1">
                          <span className="text-[11px] text-muted-foreground">缓存与降噪省流</span>
                          <div className="flex flex-wrap items-baseline justify-between gap-2 tabular-nums">
                            <span className="text-sm font-semibold text-foreground">
                              {activeUsage.savedRequestsTotal} 次
                            </span>
                            <span className="text-[11px] text-muted-foreground">
                              {totalLookups > 0 ? `省 ${saveRate}%` : "-"}
                            </span>
                          </div>
                        </div>
                        <div className="flex min-w-0 flex-col gap-0.5 px-2 py-1">
                          <span className="text-[11px] text-muted-foreground">向量写入</span>
                          <div className="flex flex-wrap items-baseline justify-between gap-2 tabular-nums">
                            <span className="text-sm font-semibold text-foreground">
                              {activeUsage.writeCalls} 次
                            </span>
                            <span className="text-[11px] text-muted-foreground">仅向量同步</span>
                          </div>
                        </div>
                        <div className="flex min-w-0 flex-col gap-0.5 px-2 py-1">
                          <span className="text-[11px] text-muted-foreground">记忆提炼</span>
                          <div className="flex flex-wrap items-baseline justify-between gap-2 tabular-nums">
                            <span className="text-sm font-semibold text-foreground">
                              {activeUsage.distillCalls} 批
                            </span>
                            <span className="text-[11px] text-muted-foreground">
                              {activeUsage.distillItems > 0 ? `提炼 ${activeUsage.distillItems} 条` : "0 条"}
                            </span>
                          </div>
                        </div>
                      </>
                    )}
                    <div className="flex min-w-0 flex-col gap-0.5 px-2 py-1">
                      <span className="text-[11px] text-muted-foreground">记忆采纳</span>
                      <div className="flex flex-wrap items-baseline justify-between gap-2 tabular-nums">
                        <span className="text-sm font-semibold text-foreground">{totalReads} 次</span>
                        <span className="text-[11px] text-muted-foreground">{adoptionSubtext}</span>
                      </div>
                    </div>
                  </div>
                </section>
              )
            })()}

            {/* 子视图路由 */}
            {activeTab === "inbox" && (
              <MemoryApprovalInbox
                refreshTick={refreshTick}
                highlightProposalId={highlightProposalId}
                onMutated={refreshAll}
              />
            )}

            {activeTab === "stale_conflicts" && (
              <MemoryStaleConflictView
                refreshTick={refreshTick}
                projectId={domainFilter === "project" ? selectedProjectId || undefined : undefined}
                onOpenEntry={(entry) => {
                  setDrawerEntry(entry)
                  setDrawerOpen(true)
                }}
                onMutated={refreshAll}
              />
            )}

            {activeTab === "dream" && (
              <MemoryDreamView
                refreshTick={refreshTick}
                onMutated={refreshAll}
              />
            )}

            {rules && <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-medium">置顶规则</h2>
              <RuleImport onDraft={value => { setDraft(value); setCreateOpen(true) }} />
            </div>}
            {status && (activeTab === "entries" || rules) && (
              <div className="space-y-4">
                {/* 项目视图下显示 Repo Map 结构地图 */}
                {local && domainFilter === "project" && selectedProjectId && (
                  <MemoryRepoMapPanel
                    projectId={selectedProjectId}
                    projectName={activeProjectMeta?.name}
                  />
                )}

                {/* 移动端次级作用域选择器 & Bot 子作用域切换 */}
                {domainFilter === "bot" && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/60 px-3 py-2">
                    <ToggleGroup
                      variant="default"
                      size="sm"
                      spacing={0}
                      aria-label="智能体经验范围"
                      value={[botSubScope]}
                      onValueChange={(nextValues) => {
                        const next = nextValues[0]
                        if (next === "project" || next === "global") setBotSubScope(next)
                      }}
                    >
                      <ToggleGroupItem
                        value="project"
                        className="whitespace-nowrap text-xs text-muted-foreground aria-pressed:text-foreground"
                      >
                        本工程专属经验
                      </ToggleGroupItem>
                      <ToggleGroupItem
                        value="global"
                        className="whitespace-nowrap text-xs text-muted-foreground aria-pressed:text-foreground"
                      >
                        跨项目通用经验
                      </ToggleGroupItem>
                    </ToggleGroup>
                    {(status?.facets.bots.length ?? 0) > 0 && (
                      <Select
                        value={selectedBotId}
                        items={botItems}
                        onValueChange={(val) => {
                          if (val) setSelectedBotId(val)
                        }}
                      >
                        <SelectTrigger size="sm" className="min-w-36 w-auto max-w-56 text-xs">
                          <SelectValue placeholder="选择智能体" />
                        </SelectTrigger>
                        <SelectContent>
                          {status?.facets.bots.map((b) => (
                            <SelectItem key={b.botId} value={b.botId} className="text-xs">
                              {b.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                )}

                {/* 搜索与排序工具栏 */}
                <div className="tonal-surface flex flex-wrap items-center gap-2 rounded-xl p-3">
                  <div className="relative min-w-[170px] flex-1">
                    <SearchIcon className="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <Input
                      disabled={offline && !rules}
                      value={queryInput}
                      onChange={(e) => setQueryInput(e.target.value)}
                      placeholder="按标题、摘要或关联路径检索…"
                      className="pl-8 h-8 text-xs"
                    />
                  </div>

                  {local && (
                    <Select
                      value={entryStatusFilter}
                      items={ENTRY_STATUS_ITEMS}
                      onValueChange={(val) => {
                        if (val === "active" || val === "pinned" || val === "stale" || val === "all") {
                          setEntryStatusFilter(val)
                        }
                      }}
                    >
                      <SelectTrigger className="h-8 min-w-[6.5rem] w-auto text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {(Object.entries(ENTRY_STATUS_ITEMS) as Array<["active" | "pinned" | "stale" | "all", string]>).map(
                          ([value, label]) => (
                            <SelectItem key={value} value={value} className="text-xs">
                              {label}
                            </SelectItem>
                          ),
                        )}
                      </SelectContent>
                    </Select>
                  )}
                  <Select
                    value={sortBy}
                    items={ENTRY_SORT_ITEMS}
                    onValueChange={(val) => {
                      if (
                        val === "updated_desc" ||
                        val === "hits_desc" ||
                        val === "reads_desc" ||
                        val === "relevance"
                      ) {
                        setSortBy(val)
                      }
                    }}
                  >
                    <SelectTrigger className="h-8 min-w-[7rem] w-auto text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(
                        Object.entries(ENTRY_SORT_ITEMS) as Array<
                          ["updated_desc" | "reads_desc" | "hits_desc" | "relevance", string]
                        >
                      ).map(([value, label]) => (
                        <SelectItem key={value} value={value} className="text-xs">
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <Badge variant="secondary" className="text-[11px] h-8 px-2.5 rounded-md whitespace-nowrap">
                    {searchMode === "semantic" ? "语义检索" : "关键词检索"} · {entriesTotal} 条
                  </Badge>
                </div>

                {/* 记忆条目列表（3行信息密度 + 常驻三点菜单） */}
                {entriesLoading ? (
                  <div className="flex items-center justify-center py-16 gap-2 text-xs text-muted-foreground">
                    <Spinner />
                    <span>正在加载记忆条目…</span>
                  </div>
                ) : entries.length === 0 ? (
                  <Empty className="tonal-surface border-0 flex flex-col items-center justify-center py-14 text-center gap-3">
                      <BrainCircuitIcon className="size-8 text-muted-foreground/60" />
                      <div className="space-y-1">
                        <p className="text-sm font-medium text-foreground">暂无符合条件的记忆</p>
                        <p className="text-xs text-muted-foreground max-w-md">
                          {rules ? "仅置顶必须长期遵守的规则。" : "可以通过「新建记忆」记录重要经验。"}
                        </p>
                      </div>
                    </Empty>
                ) : (
                  <div className="space-y-1.5">
                    {entries.map((entry) => {
                      const relatedCount = entry.relatedPaths?.length ?? 0
                      const openEntryDrawer = () => {
                        setDrawerEntry(entry)
                        setDrawerOpen(true)
                      }
                      return (
                        <Card
                          variant="surface"
                          key={entry.id}
                          size="sm"
                          role="button"
                          tabIndex={0}
                          aria-label={`打开记忆：${entry.title}`}
                          className="py-0 gap-0 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors cursor-pointer"
                          onClick={openEntryDrawer}
                          onKeyDown={(e) => {
                            if (e.target !== e.currentTarget) return
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault()
                              openEntryDrawer()
                            }
                          }}
                        >
                          <CardContent className="px-3 py-2 space-y-1">
                            {/* 第一行：标题 + 域/置顶/状态徽标 + 紧凑元信息 + 操作菜单 */}
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                <span className="text-sm font-medium text-foreground truncate min-w-0">
                                  {entry.title}
                                </span>
                                <div className="flex items-center gap-1 shrink-0">
                                  <MemoryScopeBadge scope={entry.scope} />
                                  <MemoryKindBadge kind={entry.kind} />
                                  <MemoryPinnedBadge pinned={entry.pinned} />
                                  <MemoryApplicabilityBadge
                                    applicability={entry.applicability}
                                    pinned={entry.pinned}
                                    showUnclassified
                                  />
                                  {entry.status !== "active" && <MemoryStatusBadge status={entry.status} />}
                                </div>
                              </div>

                              <div
                                className="flex items-center gap-2 shrink-0"
                                onClick={(e) => e.stopPropagation()}
                                onKeyDown={(e) => e.stopPropagation()}
                              >
                                <div className="hidden sm:inline-flex items-center gap-1.5 text-[11px] text-muted-foreground tabular-nums">
                                  {local && <span>{formatMemoryExposureAdoption(entry.hitCount, entry.readCount)}</span>}
                                  <span>{formatMemoryRelativeTime(entry.updatedAt)}</span>
                                  {relatedCount > 0 && (
                                    <>
                                      <span>·</span>
                                      <span>{relatedCount} 路径</span>
                                    </>
                                  )}
                                </div>
                                <DropdownMenu>
                                  <DropdownMenuTrigger
                                    render={
                                      <Button
                                        size="icon-xs"
                                        variant="ghost"
                                        aria-label={`操作 ${entry.title}`}
                                      />
                                    }
                                  >
                                    <MoreHorizontalIcon className="size-4" />
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent align="end">
                                    <DropdownMenuItem onClick={openEntryDrawer}>
                                      查看详情与全文
                                    </DropdownMenuItem>
                                    {native && entry.pinned && <DropdownMenuItem onClick={() => void exportRule(entry)}>导出 Markdown</DropdownMenuItem>}
                                    <DropdownMenuItem disabled={offline && !entry.pinned} onClick={() => void handleQuickPin(entry)}>
                                      <PinIcon className="size-3.5" />
                                      {entry.pinned ? "取消置顶" : "设为置顶"}
                                    </DropdownMenuItem>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem
                                      variant="destructive"
                                      disabled={offline && !entry.pinned}
                                      onClick={() => void handleQuickForget(entry)}
                                    >
                                      <Trash2Icon className="size-3.5" />
                                      {native ? "遗忘" : "遗忘（移入回收站）"}
                                    </DropdownMenuItem>
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              </div>
                            </div>

                            {/* 第二行：L0 摘要单行紧凑截断 */}
                            <p className="text-xs text-muted-foreground line-clamp-1 leading-snug">
                              {entry.abstract}
                            </p>

                            {/* 窄屏兜底元信息行 */}
                            <div className="flex sm:hidden flex-wrap items-center gap-2 text-[11px] text-muted-foreground tabular-nums">
                              {local && <span>{formatMemoryExposureAdoption(entry.hitCount, entry.readCount)}</span>}
                              <span>{formatMemoryRelativeTime(entry.updatedAt)}</span>
                              {relatedCount > 0 && <span>{relatedCount} 路径</span>}
                            </div>
                          </CardContent>
                        </Card>
                      )
                    })}

                    {entriesCursor && (
                      <div className="flex justify-center pt-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={entriesLoadingMore}
                          onClick={() => void loadEntries(entriesCursor, true)}
                        >
                          {entriesLoadingMore && <Spinner data-icon="inline-start" />}
                          加载更多记忆
                          <ChevronRightIcon className="size-3.5" />
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {activeTab === "trash" && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/60 px-4 py-2.5 text-xs">
                  <span className="text-muted-foreground">
                    被遗忘的记忆会保留 30 天，期间可一键恢复；过期或手动清除后将不可恢复。
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      size="xs"
                      variant="secondary"
                      disabled={trashBusy || trashItems.length === 0}
                      onClick={() => void handlePurgeTrash("expired_only")}
                    >
                      清理已过期
                    </Button>
                    <Button
                      size="xs"
                      variant="destructive"
                      disabled={trashBusy || trashItems.length === 0}
                      onClick={() => setPurgeAllConfirmOpen(true)}
                    >
                      清空回收站
                    </Button>
                  </div>
                </div>

                {trashLoading ? (
                  <div className="flex items-center justify-center py-14 gap-2 text-xs text-muted-foreground">
                    <Spinner />
                    <span>正在加载回收站…</span>
                  </div>
                ) : trashItems.length === 0 ? (
                  <Empty className="tonal-surface border-0 flex flex-col items-center justify-center py-14 text-center gap-2">
                      <CheckCircle2Icon className="size-7 text-muted-foreground/50" />
                      <p className="text-sm font-medium">回收站为空</p>
                    </Empty>
                ) : (
                  <div className="space-y-1.5">
                    {trashItems.map((item) => (
                      <Card variant="surface" key={item.id} size="sm" className="py-0 gap-0">
                        <CardContent className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-medium truncate">{item.title}</span>
                              <MemoryScopeBadge scope={item.scope} />
                              <Badge variant="outline" className="text-[11px]">
                                {formatMemoryCountdown(item.purgeAt)}
                              </Badge>
                            </div>
                            <p className="text-xs text-muted-foreground line-clamp-1">
                              {item.abstract}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Button
                              size="xs"
                              variant="secondary"
                              disabled={trashBusy}
                              onClick={() => void handleRestoreTrash(item)}
                            >
                              <RotateCcwIcon className="size-3" />
                              恢复
                            </Button>
                            <Button
                              size="xs"
                              variant="ghost"
                              className="text-destructive hover:text-destructive"
                              disabled={trashBusy}
                              onClick={() => {
                                setPermDeleteTarget(item)
                                setPermDeleteClearFingerprint(false)
                              }}
                            >
                              彻底删除
                            </Button>
                          </div>
                        </CardContent>
                      </Card>
                    ))}

                    {trashCursor && (
                      <div className="flex justify-center pt-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={trashBusy}
                          onClick={() => void loadTrash(trashCursor, true)}
                        >
                          加载更多
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </main>

      {/* 右侧按需详情抽屉 */}
      <MemoryEntryDrawer
        entry={drawerEntry}
        native={native}
        readOnly={offline && !drawerEntry?.pinned}
        open={drawerOpen}
        facets={status?.facets}
        onOpenChange={setDrawerOpen}
        onEntryUpdated={(updated) => {
          setDrawerEntry(updated)
          setEntries((prev) => prev.map((e) => (e.id === updated.id ? updated : e)))
          refreshAll()
        }}
        onEntryForgotten={(entryId) => {
          setEntries((prev) => prev.filter((e) => e.id !== entryId))
          refreshAll()
        }}
        onJumpToInbox={(proposalId) => {
          setActiveTab("inbox")
          setHighlightProposalId(proposalId)
        }}
      />

      {/* 新建记忆弹窗 */}
      {native && syncOpen && <MemorySyncDialog action="import" onClose={() => { setSyncOpen(false); refreshAll() }} />}
      <MemoryCreateDialog
        native={native}
        draft={draft}
        defaultPinned={rules || !!draft}
        pinnedOnly={offline}
        open={createOpen}
        defaultScope={defaultCreateScope}
        defaultProjectId={selectedProjectId || undefined}
        defaultGroupId={selectedGroupId || undefined}
        defaultBotId={selectedBotId || undefined}
        facets={status?.facets}
        onOpenChange={open => { setCreateOpen(open); if (!open) setDraft(undefined) }}
        onCreated={() => refreshAll()}
      />

      {local && (
        <>
          {/* 清空回收站二次确认 */}
          <ConfirmAlertDialog
            open={purgeAllConfirmOpen}
            onOpenChange={setPurgeAllConfirmOpen}
            title="确认清空全部回收站记忆？"
            description="清空后回收站内所有记忆正文将永久删除，不可撤销。"
            confirmLabel="确认清空"
            pending={trashBusy}
            onConfirm={() => handlePurgeTrash("all")}
          />

          {/* 彻底删除单条（可选清除防复燃指纹） */}
          <Dialog
            open={Boolean(permDeleteTarget)}
            onOpenChange={(open) => {
              if (!open && !trashBusy) setPermDeleteTarget(null)
            }}
          >
            <DialogContent showCloseButton={!trashBusy} className="tonal-form bg-background sm:max-w-md">
              <DialogHeader>
                <DialogTitle>彻底删除记忆？</DialogTitle>
                <DialogDescription>
                  将永久移除「{permDeleteTarget?.title}」，删除后无法从回收站找回。
                </DialogDescription>
              </DialogHeader>
              <Label className="flex cursor-pointer items-start gap-2 py-1 text-xs font-normal text-foreground">
                <Checkbox
                  className="mt-0.5"
                  checked={permDeleteClearFingerprint}
                  onCheckedChange={setPermDeleteClearFingerprint}
                />
                <span className="leading-snug">
                  同时清除防复燃指纹（允许系统未来从新对话中重新提炼相似结论）
                </span>
              </Label>
              <DialogFooter>
                <Button
                  variant="secondary"
                  disabled={trashBusy}
                  onClick={() => setPermDeleteTarget(null)}
                >
                  取消
                </Button>
                <Button
                  variant="destructive"
                  disabled={trashBusy}
                  onClick={() => void handleConfirmPermDelete()}
                >
                  {trashBusy && <Spinner data-icon="inline-start" />}
                  永久删除
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  )
}

function RailItem({
  active,
  icon: Icon,
  label,
  badge,
  badgeVariant = "secondary",
  onClick,
}: {
  active: boolean
  icon: React.ComponentType<{ className?: string }>
  label: string
  badge?: number
  badgeVariant?: "secondary" | "destructive" | "warning"
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-[13px] transition-colors text-left",
        active
          ? "bg-accent text-accent-foreground font-medium"
          : "text-foreground/80 hover:bg-muted/70",
      )}
    >
      <span className="flex items-center gap-2 min-w-0">
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{label}</span>
      </span>
      {typeof badge === "number" && (
        <Badge variant={badgeVariant} className="text-[11px] h-5 px-1.5 tabular-nums shrink-0">
          {badge}
        </Badge>
      )}
    </button>
  )
}

function MobilePill({
  active,
  label,
  onClick,
}: {
  active: boolean
  label: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "shrink-0 rounded-full px-3 py-1 text-xs font-medium transition-colors",
        active
          ? "bg-primary text-primary-foreground"
          : "bg-background text-muted-foreground border-border hover:text-foreground",
      )}
    >
      {label}
    </button>
  )
}
