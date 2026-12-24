import { BundleProvider, ShareButton } from "@/components/market/community"
import { copyTextToClipboard } from "@/lib/clipboard-files"
import { Card } from "@/components/ui/card"
import { catalogHeader, catalogBody, catalogGrid, CatalogSearch, useCatalogQuery } from "@/components/catalog-controls"
import * as React from "react"
import {
  AlertCircleIcon,
  AlertTriangleIcon,
  CopyIcon,
  DownloadIcon,
  FolderSearchIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  StoreIcon,
  Trash2Icon,
  UploadIcon,
  ChevronDownIcon,
  UsersIcon,
} from "lucide-react"
import { McpToolsPanel } from "@/components/skills/mcp-tools-panel"
import { SkillAdoptDrawer } from "@/components/skills/skill-adopt-drawer"
import { SkillBindingsDrawer } from "@/components/skills/skill-bindings-drawer"
import { SkillEditorDrawer, type SkillEditorMode } from "@/components/skills/skill-editor-drawer"
import { SkillMarketplacePanel } from "@/components/skills/skill-marketplace-panel"
import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { ScrollArea } from "@/components/ui/scroll-area"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { toast } from "@/components/ui/toast"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import type { BotGroup, TaskBot } from "@/lib/gateway-api"
import {
  aggregateSkillProjectionState,
  ALL_SKILL_TARGET_RUNTIMES,
  buildSkillExportMarkdown,
  formatSkillRuntimeLabel,
  normalizeSkillRuntimes,
  SKILL_CENTER_CHANGED_EVENT,
  skillCenterApi,
  summarizeScopedSkillBindings,
  type SkillCenterMcpView,
  type SkillCenterSkillView,
  type SkillProjectionStatusItem,
} from "@/lib/skill-center-api"
import { enqueueSkillInstall } from "@/lib/skill-install-queue"
import {
  skillMarketplaceApi,
  type SkillMarketplaceUpdateItem,
} from "@/lib/skill-marketplace-api"
import { cn } from "@/lib/utils"

type SkillSourceFilter = "all" | "local" | "git" | "adopted" | "v1-plugin"

interface SkillsViewProps {
  active?: boolean
  bots: TaskBot[]
  groups: BotGroup[]
  onRefreshBots?: () => void
  onOpenPlugins?: () => void
}

function resolveSkillSourceTag(skill: SkillCenterSkillView): {
  filterGroup: Exclude<SkillSourceFilter, "all">
  label: string
} {
  if (skill.origin === "v1-plugin" || skill.source === "v1-plugin") {
    return { filterGroup: "v1-plugin", label: "旧插件" }
  }
  if (skill.source === "adopted") {
    return { filterGroup: "adopted", label: "已纳管" }
  }
  if (skill.source === "git") {
    return { filterGroup: "git", label: "Git" }
  }
  if (skill.source === "migrated") {
    return { filterGroup: "local", label: "已迁移" }
  }
  return { filterGroup: "local", label: "本地" }
}

const PROJECTION_MODE_LABELS: Record<SkillProjectionStatusItem["mode"], string> = {
  symlink: "目录",
  prompt: "会话",
  skipped: "跳过",
}

const PROJECTION_STATE_LABELS: Record<SkillProjectionStatusItem["state"], string> = {
  synced: "已同步",
  degraded: "降级",
  error: "异常",
  not_applicable: "未适用",
}

const PROJECTION_STATE_DOT_CLASSES: Record<SkillProjectionStatusItem["state"], string> = {
  synced: "bg-success",
  degraded: "bg-warning",
  error: "bg-destructive",
  not_applicable: "bg-muted-foreground/40",
}

export function SkillsView({
  active = false,
  bots,
  groups,
  onRefreshBots,
  onOpenPlugins,
}: SkillsViewProps) {
  const [tab, setTab] = React.useState<"skills" | "market" | "mcp">("skills")
  const [skills, setSkills] = React.useState<SkillCenterSkillView[]>([])
  const [mcpServers, setMcpServers] = React.useState<SkillCenterMcpView[]>([])
  const [updates, setUpdates] = React.useState<SkillMarketplaceUpdateItem[]>([])
  const [loading, setLoading] = React.useState(true)
  const [syncingAll, setSyncingAll] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [sourceFilter, setSourceFilter] = React.useState<SkillSourceFilter>("all")
  const [pendingIds, setPendingIds] = React.useState<Record<string, boolean>>({})
  const scrollViewportRef = React.useRef<HTMLDivElement | null>(null)

  const [editorState, setEditorState] = React.useState<{
    open: boolean
    mode: SkillEditorMode
    skill: SkillCenterSkillView | null
  }>({ open: false, mode: "create", skill: null })
  const [adoptOpen, setAdoptOpen] = React.useState(false)
  const [bindingsTarget, setBindingsTarget] = React.useState<SkillCenterSkillView | null>(null)
  const [deleteTarget, setDeleteTarget] = React.useState<SkillCenterSkillView | null>(null)
  const [updateOverwriteTarget, setUpdateOverwriteTarget] =
    React.useState<SkillCenterSkillView | null>(null)

  const loadAll = React.useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const [skillsResp, mcpResp, updatesResp] = await Promise.all([
        skillCenterApi.listSkills().catch(() => ({ ok: false, items: [] as SkillCenterSkillView[] })),
        skillCenterApi.listMcpServers().catch(() => ({ ok: false, items: [] as SkillCenterMcpView[] })),
        skillMarketplaceApi
          .listUpdates(false)
          .catch(() => ({ ok: false, items: [] as SkillMarketplaceUpdateItem[] })),
      ])
      setSkills(Array.isArray(skillsResp.items) ? skillsResp.items : [])
      setMcpServers(Array.isArray(mcpResp.items) ? mcpResp.items : [])
      setUpdates(Array.isArray(updatesResp.items) ? updatesResp.items : [])
    } finally {
      if (!silent) setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    void loadAll(false)
  }, [loadAll])

  React.useEffect(() => {
    if (!active) return
    void loadAll(true)
  }, [active, loadAll])

  React.useEffect(() => {
    const onChanged = () => {
      void loadAll(true)
      void onRefreshBots?.()
    }
    window.addEventListener(SKILL_CENTER_CHANGED_EVENT, onChanged)
    return () => window.removeEventListener(SKILL_CENTER_CHANGED_EVENT, onChanged)
  }, [loadAll, onRefreshBots])

  const normalizedQuery = useCatalogQuery(query).trim().toLowerCase()
  const filteredSkills = skills.filter((skill) => {
    const tag = resolveSkillSourceTag(skill)
    if (sourceFilter !== "all" && tag.filterGroup !== sourceFilter) return false
    if (!normalizedQuery) return true
    return (
      (skill.name || "").toLowerCase().includes(normalizedQuery) ||
      skill.id.toLowerCase().includes(normalizedQuery) ||
      (skill.description || "").toLowerCase().includes(normalizedQuery)
    )
  })

  const setSkillPending = (id: string, busy: boolean) => {
    setPendingIds((prev) => {
      const next = { ...prev }
      if (busy) next[id] = true
      else delete next[id]
      return next
    })
  }

  const handleSyncProjections = async () => {
    if (syncingAll) return
    setSyncingAll(true)
    try {
      const resp = await skillCenterApi.syncProjections()
      toast.add({ title: `已同步 ${resp.skillCount} 项技能`, type: "success" })
      await loadAll(true)
    } catch (err) {
      toast.add({
        title: "重新同步失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setSyncingAll(false)
    }
  }

  const handleToggleSkill = async (skill: SkillCenterSkillView, nextEnabled: boolean) => {
    if (pendingIds[skill.id] || skill.origin === "v1-plugin") return
    setSkillPending(skill.id, true)
    try {
      const resp = await skillCenterApi.updateSkill(skill.id, { enabled: nextEnabled })
      setSkills((prev) => prev.map((s) => (s.id === skill.id ? resp.item : s)))
    } catch (err) {
      toast.add({
        title: "更新技能状态失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setSkillPending(skill.id, false)
    }
  }

  const handleExportSkill = async (skill: SkillCenterSkillView) => {
    const md = buildSkillExportMarkdown(skill)
    try {
      const blob = new Blob([md], { type: "text/markdown;charset=utf-8" })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement("a")
      anchor.href = url
      anchor.download = `${skill.id || "SKILL"}.md`
      anchor.click()
      URL.revokeObjectURL(url)
    } catch {
      try {
        await copyTextToClipboard(md)
        toast.add({ title: "已复制技能内容", type: "info" })
      } catch {
        toast.add({ title: "复制失败", type: "error" })
      }
    }
  }

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return
    const target = deleteTarget
    setSkillPending(target.id, true)
    try {
      await skillCenterApi.deleteSkill(target.id)
      setSkills((prev) => prev.filter((s) => s.id !== target.id))
      toast.add({ title: `已删除「${target.name || target.id}」`, type: "success" })
      setDeleteTarget(null)
    } catch (err) {
      toast.add({
        title: "删除技能失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setSkillPending(target.id, false)
    }
  }

  const deleteBoundSummary = deleteTarget
    ? deleteTarget.bindings?.scope === "scoped"
      ? "删除后将停止在已绑定范围内生效。"
      : "删除后将停止在所有已启用引擎中生效。"
    : ""

  const existingSkillIds = React.useMemo(() => skills.map((s) => s.id), [skills])
  const installedSkillsById = React.useMemo(
    () => new Map(skills.map((s) => [s.id, s])),
    [skills]
  )
  const updatesBySkillId = React.useMemo(
    () => new Map(updates.map((u) => [u.skillId, u])),
    [updates]
  )

  const handleRequestLocalSkillUpdate = (skill: SkillCenterSkillView) => {
    const updateInfo = updatesBySkillId.get(skill.id)
    if (!updateInfo) return
    if (
      skill.source === "local" ||
      skill.source === "adopted" ||
      skill.source === "custom"
    ) {
      setUpdateOverwriteTarget(skill)
      return
    }
    enqueueSkillInstall({
      marketId: updateInfo.marketId || skill.id,
      name: skill.name || updateInfo.name || skill.id,
      mode: "update",
    })
  }

  return (
    <BundleProvider active={active} kind="skill"><TooltipProvider>
      <div className="flex h-full min-h-0 flex-1 flex-col bg-background tonal-form">
        <Tabs
          value={tab}
          onValueChange={(next) => {
            if (next === "skills" || next === "market" || next === "mcp") setTab(next)
          }}
          className="flex h-full min-h-0 flex-1 flex-col gap-0"
        >
          <header className={catalogHeader}>
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <SidebarTrigger className="md:hidden" />
              <h1 className="text-base font-semibold leading-[1.35] tracking-[-0.01em] text-foreground">技能</h1>
              <TabsList className="h-8">
                <TabsTrigger value="skills" className="gap-1.5 px-1.5 text-xs sm:px-3">
                  <span>我的技能</span>
                  {updates.length > 0 && (
                    <span
                      aria-label="有可更新技能"
                      className="size-1.5 rounded-full bg-primary"
                    />
                  )}
                </TabsTrigger>
                <TabsTrigger value="market" className="gap-1.5 px-1.5 text-xs sm:px-3">
                  <StoreIcon className="size-3.5" />
                  <span>技能市场</span>
                </TabsTrigger>
                <TabsTrigger value="mcp" className="px-1.5 text-xs sm:px-3">
                  MCP 工具
                </TabsTrigger>
              </TabsList>
            </div>
          </header>

          <ScrollArea viewportRef={scrollViewportRef} className="min-h-0 flex-1">
            <div className={catalogBody}>
              <TabsContent value="skills" className="mt-0 space-y-3">
                <div className="tonal-surface flex flex-wrap items-center justify-between gap-2.5 rounded-xl p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <CatalogSearch value={query} onChange={setQuery} placeholder="搜索技能名称或描述…" />
                    <div className="inline-flex flex-wrap gap-1.5" role="group" aria-label="来源筛选">
                      {(
                        [
                          { value: "all", label: "全部" },
                          { value: "local", label: "本地" },
                          { value: "git", label: "Git" },
                          { value: "adopted", label: "已纳管" },
                          { value: "v1-plugin", label: "旧插件" },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setSourceFilter(opt.value)}
                          className={cn(
                            "h-7 rounded-full px-2.5 text-xs font-medium transition-colors",
                            sourceFilter === opt.value
                              ? "bg-primary text-primary-foreground"
                              : "bg-secondary text-muted-foreground hover:bg-accent hover:text-foreground",
                          )}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            disabled={syncingAll}
                            aria-label="重新同步"
                            onClick={() => void handleSyncProjections()}
                          />
                        }
                      >
                        <RefreshCwIcon className={cn("size-3.5", syncingAll && "animate-spin")} />
                      </TooltipTrigger>
                      <TooltipContent>重新同步全部引擎</TooltipContent>
                    </Tooltip>

                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => setAdoptOpen(true)}
                    >
                      <FolderSearchIcon data-icon="inline-start" />
                      发现本机
                    </Button>

                    <DropdownMenu>
                      <DropdownMenuTrigger render={<Button size="sm"><PlusIcon data-icon="inline-start" />新建技能<ChevronDownIcon data-icon="inline-end" /></Button>} />
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => setEditorState({ open: true, mode: "create", skill: null })}><PlusIcon />新建技能</DropdownMenuItem>
                        <DropdownMenuItem onClick={() => setEditorState({ open: true, mode: "import", skill: null })}><UploadIcon />导入技能</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>

                {loading ? (
                  <div className={catalogGrid}>
                    {[0, 1, 2, 3].map((idx) => (
                      <Skeleton key={idx} className="h-28 rounded-xl" />
                    ))}
                  </div>
                ) : skills.length === 0 ? (
                  <Empty className="border-0 tonal-surface py-12">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <SparklesIcon />
                      </EmptyMedia>
                      <EmptyTitle>暂无技能</EmptyTitle>
                    </EmptyHeader>
                    <EmptyContent className="flex-row flex-wrap justify-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => setTab("market")}
                      >
                        <StoreIcon data-icon="inline-start" />
                        逛技能市场
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => setAdoptOpen(true)}
                      >
                        发现本机
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => setEditorState({ open: true, mode: "create", skill: null })}
                      >
                        新建技能
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => setEditorState({ open: true, mode: "import", skill: null })}
                      >
                        导入
                      </Button>
                    </EmptyContent>
                  </Empty>
                ) : filteredSkills.length === 0 ? (
                  <Empty className="tonal-surface border-0 flex flex-col items-center gap-2 rounded-xl px-4 py-10 text-center">
                    <span className="text-xs text-muted-foreground">没有匹配的技能</span>
                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      onClick={() => {
                        setQuery("")
                        setSourceFilter("all")
                      }}
                    >
                      重置筛选
                    </Button>
                  </Empty>
                ) : (
                  <div className={catalogGrid}>
                    {filteredSkills.map((skill) => {
                      const tag = resolveSkillSourceTag(skill)
                      const isLegacy = tag.filterGroup === "v1-plugin"
                      const isPending = Boolean(pendingIds[skill.id])
                      const bindingSummary = summarizeScopedSkillBindings(skill.bindings)
                      const selectedRuntimes = normalizeSkillRuntimes(skill.bindings?.runtimes)
                      const restrictedRuntimeCount =
                        skill.bindings?.runtimes &&
                        skill.bindings.runtimes.length > 0 &&
                        selectedRuntimes.length < ALL_SKILL_TARGET_RUNTIMES.length
                          ? selectedRuntimes.length
                          : null
                      const projectionAggregate = aggregateSkillProjectionState(
                        skill.projections,
                        skill.enabled,
                      )

                      return (
                        <Card
                          variant="surface"
                          key={`${skill.origin}:${skill.id}`}
                          className="flex flex-col justify-between gap-2 rounded-xl p-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span className="truncate text-sm font-semibold text-foreground">
                                {skill.name || skill.id}
                              </span>
                              <Badge variant="secondary" className="h-5 px-1.5 text-[11px] font-normal">
                                {tag.label}
                              </Badge>
                              {updatesBySkillId.has(skill.id) && (
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="secondary"
                                  className="h-5 border-primary/40 px-1.5 text-[11px] text-primary"
                                  onClick={() => handleRequestLocalSkillUpdate(skill)}
                                >
                                  有更新
                                </Button>
                              )}
                            </div>

                            <div className="flex shrink-0 items-center gap-2">
                              <Switch
                                size="sm"
                                checked={skill.enabled}
                                disabled={isPending || isLegacy}
                                aria-label={
                                  skill.enabled
                                    ? `停用 ${skill.name || skill.id}`
                                    : `启用 ${skill.name || skill.id}`
                                }
                                onCheckedChange={(checked) => void handleToggleSkill(skill, checked)}
                              />
                              <DropdownMenu>
                                <DropdownMenuTrigger
                                  render={
                                    <Button
                                      type="button"
                                      size="icon-xs"
                                      variant="ghost"
                                      disabled={isPending}
                                      aria-label="更多操作"
                                    />
                                  }
                                >
                                  <MoreHorizontalIcon className="size-4" />
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="min-w-36">
                                  {!isLegacy && (
                                    <>
                                      <DropdownMenuItem
                                        onClick={() =>
                                          setEditorState({ open: true, mode: "edit", skill })
                                        }
                                      >
                                        <PencilIcon />
                                        编辑
                                      </DropdownMenuItem>
                                      <DropdownMenuItem onClick={() => setBindingsTarget(skill)}>
                                        <UsersIcon />
                                        分配
                                      </DropdownMenuItem>
                                    </>
                                  )}
                                  <DropdownMenuItem onClick={() => void handleExportSkill(skill)}>
                                    <DownloadIcon />
                                    导出
                                  </DropdownMenuItem>
                                  {isLegacy && onOpenPlugins && (
                                    <DropdownMenuItem onClick={onOpenPlugins}>
                                      <CopyIcon />
                                      前往插件迁移
                                    </DropdownMenuItem>
                                  )}
                                  {!isLegacy && (
                                    <>
                                      <DropdownMenuSeparator />
                                      <DropdownMenuItem
                                        variant="destructive"
                                        onClick={() => setDeleteTarget(skill)}
                                      >
                                        <Trash2Icon />
                                        删除
                                      </DropdownMenuItem>
                                    </>
                                  )}
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </div>
                          </div>

                          {(
                            <p className="line-clamp-2 h-9 text-xs leading-[18px] text-muted-foreground">
                              {skill.description}
                            </p>
                          )}

                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            {!isLegacy && <ShareButton localId={skill.id} />}
                            {isLegacy ? (
                              <Badge variant="secondary" className="h-5 px-2 text-[11px] font-normal">
                                {bindingSummary.shortLabel}
                              </Badge>
                            ) : (
                              <button
                                type="button"
                                title="调整生效范围"
                                onClick={() => setBindingsTarget(skill)}
                                className={cn(
                                  "inline-flex h-5 items-center gap-1 rounded-full px-2 text-[11px] font-medium transition-colors",
                                  bindingSummary.isEmptyScoped
                                    ? "border-transparent bg-warning-soft text-warning-foreground hover:bg-warning-soft"
                                    : "border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80",
                                )}
                              >
                                <SlidersHorizontalIcon className="size-2.5 opacity-75" />
                                <span>{bindingSummary.shortLabel}</span>
                              </button>
                            )}

                            {restrictedRuntimeCount !== null && (
                              <Badge
                                variant="outline"
                                className="h-5 px-1.5 text-[11px] font-normal text-muted-foreground"
                              >
                                {`限 ${restrictedRuntimeCount} 引擎`}
                              </Badge>
                            )}

                            {projectionAggregate.visible && skill.projections && (
                              <Popover>
                                <PopoverTrigger
                                  render={
                                    <button
                                      type="button"
                                      className={cn(
                                        "inline-flex h-5 items-center gap-1.5 rounded-full px-2 text-[11px] font-medium transition-colors",
                                        projectionAggregate.kind === "error"
                                          ? "border-destructive/35 bg-destructive/10 text-destructive hover:bg-destructive/15"
                                          : projectionAggregate.kind === "degraded"
                                            ? "border-transparent bg-warning-soft text-warning-foreground hover:bg-warning-soft"
                                            : projectionAggregate.kind === "synced"
                                              ? "bg-muted/40 text-foreground hover:bg-muted/70"
                                              : "border-primary/25 bg-primary/8 text-primary hover:bg-primary/14",
                                      )}
                                    />
                                  }
                                >
                                  {projectionAggregate.kind === "error" ? (
                                    <AlertCircleIcon className="size-3 shrink-0" />
                                  ) : projectionAggregate.kind === "degraded" ? (
                                    <AlertTriangleIcon className="size-3 shrink-0" />
                                  ) : projectionAggregate.kind === "synced" ? (
                                    <span className="size-1.5 shrink-0 rounded-full bg-success" />
                                  ) : (
                                    <span className="size-1.5 shrink-0 rounded-full bg-primary" />
                                  )}
                                  <span>{projectionAggregate.label}</span>
                                </PopoverTrigger>

                                <PopoverContent align="start" className="w-[280px] gap-2 p-3">
                                  <div className="flex items-center justify-between gap-2 border-b border-border/70 pb-1.5">
                                    <span className="text-xs font-semibold text-foreground">
                                      引擎投影状态
                                    </span>
                                    <button
                                      type="button"
                                      disabled={syncingAll}
                                      onClick={() => void handleSyncProjections()}
                                      className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline disabled:opacity-50"
                                    >
                                      <RefreshCwIcon
                                        className={cn("size-3", syncingAll && "animate-spin")}
                                      />
                                      重新同步
                                    </button>
                                  </div>

                                  <div className="space-y-1.5">
                                    {skill.projections.map((item) => (
                                      <div key={item.runtime} className="space-y-0.5 text-xs">
                                        <div className="flex items-center justify-between gap-2">
                                          <div className="flex min-w-0 items-center gap-1.5">
                                            <span className="truncate font-medium text-foreground">
                                              {formatSkillRuntimeLabel(item.runtime)}
                                            </span>
                                            <span className="rounded bg-muted px-1 py-px text-[10px] text-muted-foreground">
                                              {PROJECTION_MODE_LABELS[item.mode]}
                                            </span>
                                          </div>
                                          <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                                            <span
                                              className={cn(
                                                "size-1.5 rounded-full",
                                                PROJECTION_STATE_DOT_CLASSES[item.state],
                                              )}
                                            />
                                            <span
                                              className={cn(
                                                item.state === "error" && "text-destructive",
                                                item.state === "degraded" &&
                                                  "text-warning-foreground",
                                              )}
                                            >
                                              {PROJECTION_STATE_LABELS[item.state]}
                                            </span>
                                            {typeof item.targetCount === "number" &&
                                              item.targetCount > 1 && (
                                                <span>{`· ${item.targetCount} 个槽位`}</span>
                                              )}
                                          </div>
                                        </div>
                                        {item.message && (
                                          <div className="pl-0.5 text-[11px] leading-snug text-muted-foreground">
                                            {item.message}
                                          </div>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                </PopoverContent>
                              </Popover>
                            )}
                          </div>
                        </Card>
                      )
                    })}
                  </div>
                )}
              </TabsContent>

              <TabsContent value="market" className="mt-0">
                <SkillMarketplacePanel
                  bots={bots}
                  installedSkillsById={installedSkillsById}
                  updates={updates}
                  onOpenBindings={(installedId) => {
                    const matched = skills.find((s) => s.id === installedId)
                    if (matched) setBindingsTarget(matched)
                  }}
                  onRefreshCenter={() => {
                    void loadAll(true)
                    void onRefreshBots?.()
                  }}
                  scrollViewportRef={scrollViewportRef}
                />
              </TabsContent>

              <TabsContent value="mcp" className="mt-0">
                <McpToolsPanel
                  items={mcpServers}
                  loading={loading}
                  onRefresh={() => void loadAll(true)}
                  onOpenPlugins={onOpenPlugins}
                />
              </TabsContent>
            </div>
          </ScrollArea>
        </Tabs>

        <SkillEditorDrawer
          open={editorState.open}
          mode={editorState.mode}
          skill={editorState.skill}
          onOpenChange={(open) => setEditorState((prev) => ({ ...prev, open }))}
          onSaved={() => void loadAll(true)}
        />

        <SkillAdoptDrawer
          open={adoptOpen}
          existingSkillIds={existingSkillIds}
          onOpenChange={setAdoptOpen}
          onAdopted={() => void loadAll(true)}
        />

        <SkillBindingsDrawer
          skill={bindingsTarget}
          bots={bots}
          groups={groups}
          onOpenChange={(open) => {
            if (!open) setBindingsTarget(null)
          }}
          onSaved={() => void loadAll(true)}
        />

        <ConfirmAlertDialog
          open={Boolean(deleteTarget)}
          onOpenChange={(next) => {
            if (!next) setDeleteTarget(null)
          }}
          title={deleteTarget ? `确认删除「${deleteTarget.name || deleteTarget.id}」？` : "确认删除技能？"}
          description={deleteBoundSummary}
          confirmLabel="确认删除"
          destructive
          pending={deleteTarget ? Boolean(pendingIds[deleteTarget.id]) : false}
          onConfirm={handleConfirmDelete}
        />

        <ConfirmAlertDialog
          open={Boolean(updateOverwriteTarget)}
          onOpenChange={(next) => {
            if (!next) setUpdateOverwriteTarget(null)
          }}
          title={
            updateOverwriteTarget
              ? `确认更新「${updateOverwriteTarget.name || updateOverwriteTarget.id}」？`
              : "确认更新技能？"
          }
          description="该技能可能在本地修改过，更新后将覆盖本地内容，原绑定范围与智能体关联将保留。"
          confirmLabel="覆盖更新"
          onConfirm={() => {
            if (!updateOverwriteTarget) return
            const target = updateOverwriteTarget
            const info = updatesBySkillId.get(target.id)
            setUpdateOverwriteTarget(null)
            enqueueSkillInstall({
              marketId: info?.marketId || target.id,
              name: target.name || info?.name || target.id,
              mode: "update",
            })
          }}
        />
      </div>
    </TooltipProvider>
  </BundleProvider>
  )
}
