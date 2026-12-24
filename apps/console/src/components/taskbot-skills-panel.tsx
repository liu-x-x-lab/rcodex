import { TerminalIcon } from "lucide-react"
import { IconMeta, MetaText, StatusDot } from "@/components/ui/tag-meta"
import { ItemGroup, ItemSeparator } from "@/components/ui/item"
import { SkillMarketplaceDetailDrawer } from "@/components/skills/skill-marketplace-detail-drawer"
import { useMarketInstall } from "@/components/skills/market-install-confirm"
import { needsSkillReview } from "@/lib/skill-marketplace-sources"
import * as React from "react"
import {
  CheckIcon,
  ChevronDownIcon,
  ExternalLinkIcon,
  PackageIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  ShieldCheckIcon,
  SparklesIcon,
  StoreIcon,
  XIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { toast } from "@/components/ui/toast"
import {
  gatewayApi,
  type TaskBotAvailableSkill,
  type TaskBotSkillBinding,
} from "@/lib/gateway-api"
import {
  cancelQueuedSkillInstall,
  enqueueSkillInstallBatch,
  useSkillInstallQueue,
} from "@/lib/skill-install-queue"
import {
  formatCompactRepoLabel,
  safeExternalHttpsUrl,
  SKILL_MARKETPLACE_CATEGORIES,
  SKILL_MARKETPLACE_CATEGORY_LABELS,
  skillMarketplaceApi,
  type SkillMarketplaceCategory,
  type SkillMarketplaceSkillView,
  type SkillMarketplaceStarterPackView,
} from "@/lib/skill-marketplace-api"
import { cn } from "@/lib/utils"

const SOURCE_LABELS: Record<string, string> = {
  center: "技能中心",
  agents: "通用目录",
  codex: "Codex",
  claude: "Claude",
  gemini: "Gemini",
  "pi-agent": "Pi Agent",
}

const MARKET_CATEGORY_ITEMS: Record<"all" | SkillMarketplaceCategory, string> = {
  all: "全部职能",
  ...SKILL_MARKETPLACE_CATEGORY_LABELS,
}

/** 紧凑技能胶囊行：用于 IDENTITY 预览顶部或 BOT 群成员列表中快速展示已装备技能。 */
export function TaskBotSkillPills({
  skills,
  maxVisible = 6,
  onClick,
  className,
}: {
  skills?: TaskBotSkillBinding[]
  maxVisible?: number
  onClick?: () => void
  className?: string
}) {
  if (!skills || skills.length === 0) return null
  const visible = skills.slice(0, maxVisible)
  const hiddenCount = Math.max(0, skills.length - visible.length)
  return (
    <div className={cn("flex flex-wrap items-center gap-1.5", className)}>
      {visible.map((skill) => (
        <span
          key={skill.id}
          title={skill.description || skill.name}
          onClick={onClick}
          className={cn(
            "inline-flex items-center gap-1 rounded-md bg-primary/8 px-2 py-0.5 text-[11px] font-medium text-primary",
            onClick && "cursor-pointer transition-colors hover:bg-primary/14"
          )}
        >
          <SparklesIcon className="size-3 shrink-0 opacity-80" />
          <span className="max-w-36 truncate">{skill.name}</span>
        </span>
      ))}
      {hiddenCount > 0 && (
        <span className="text-[11px] text-muted-foreground">+{hiddenCount}</span>
      )}
    </div>
  )
}

/**
 * 小助手「技能卡片」面板与原位双 Tab 技能配装抽屉：
 * - 「本机已装」：快速多选绑定本机已安装技能；
 * - 「推荐与市场」：按当前智能体职能 0ms 推荐与全市场搜索，一键安装并绑定。
 */
export function TaskBotSkillsPanel({
  botId,
  botName,
  skills,
  onUpdated,
  compact = false,
}: {
  botId: string
  botName: string
  skills: TaskBotSkillBinding[]
  onUpdated?: () => void
  compact?: boolean
}) {
  const [saving, setSaving] = React.useState(false)
  const [pickerOpen, setPickerOpen] = React.useState(false)
  const [drawerTab, setDrawerTab] = React.useState<"local" | "market">("local")
  const [catalog, setCatalog] = React.useState<TaskBotAvailableSkill[]>([])
  const [loadingCatalog, setLoadingCatalog] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set())

  const [marketQuery, setMarketQuery] = React.useState("")
  const [debouncedMarketQuery, setDebouncedMarketQuery] = React.useState("")
  const [marketCategory, setMarketCategory] = React.useState<"all" | SkillMarketplaceCategory>("all")
  const [recommendedItems, setRecommendedItems] = React.useState<SkillMarketplaceSkillView[]>([])
  const [matchingPack, setMatchingPack] = React.useState<SkillMarketplaceStarterPackView | null>(
    null
  )
  const [exploreItems, setExploreItems] = React.useState<SkillMarketplaceSkillView[]>([])
  const [explorePage, setExplorePage] = React.useState(1)
  const [exploreHasMore, setExploreHasMore] = React.useState(false)
  const [loadingMarket, setLoadingMarket] = React.useState(false)
  const [loadingMoreMarket, setLoadingMoreMarket] = React.useState(false)
  const [expandedRowId, setExpandedRowId] = React.useState("")
  const [optimisticBindingId, setOptimisticBindingId] = React.useState("")

  const queueSnapshot = useSkillInstallQueue()
  const { install, dialog } = useMarketInstall(queueSnapshot.tasks)
  const [review, setReview] = React.useState<SkillMarketplaceSkillView | null>(null)
  function requestInstall(item: SkillMarketplaceSkillView) {
    if (needsSkillReview(item)) setReview(item)
    else install(item, [botId])
  }
  const taskMap = React.useMemo(
    () => new Map(queueSnapshot.tasks.map((t) => [t.marketId, t])),
    [queueSnapshot.tasks]
  )

  const prevCompletedCountRef = React.useRef(queueSnapshot.completedCount)
  React.useEffect(() => {
    if (queueSnapshot.completedCount > prevCompletedCountRef.current) {
      const boundDone = queueSnapshot.tasks.some(
        (t) =>
          t.status === "completed" &&
          t.bindBotIds.includes(botId) &&
          Date.now() - t.updatedAt < 4000
      )
      if (boundDone) {
        onUpdated?.()
      }
    }
    prevCompletedCountRef.current = queueSnapshot.completedCount
  }, [queueSnapshot.completedCount, queueSnapshot.tasks, botId, onUpdated])

  const equippedIds = React.useMemo(
    () => new Set(skills.map((s) => s.id.toLowerCase())),
    [skills]
  )

  const localInstalledMap = React.useMemo(
    () => new Map(catalog.map((item) => [item.id.toLowerCase(), item])),
    [catalog]
  )

  const availableLocalCount = React.useMemo(
    () => catalog.filter((item) => !equippedIds.has(item.id.toLowerCase())).length,
    [catalog, equippedIds]
  )

  const loadCatalog = React.useCallback(
    async (forceRefresh = false, autoSelectLanding = false) => {
      setLoadingCatalog(true)
      try {
        const resp = await gatewayApi.listAvailableTaskBotSkills(forceRefresh)
        const list = Array.isArray(resp.skills) ? resp.skills : []
        setCatalog(list)
        if (autoSelectLanding) {
          const equippable = list.filter((item) => !equippedIds.has(item.id.toLowerCase()))
          setDrawerTab(equippable.length === 0 ? "market" : "local")
        }
      } catch (err) {
        toast.add({
          title: "加载本机技能目录失败",
          description: err instanceof Error ? err.message : "请稍后重试",
          type: "error",
        })
      } finally {
        setLoadingCatalog(false)
      }
    },
    [equippedIds]
  )

  const loadMarketData = React.useCallback(
    async (nextPage = 1, append = false) => {
      if (append) setLoadingMoreMarket(true)
      else setLoadingMarket(true)

      try {
        if (!debouncedMarketQuery && nextPage === 1) {
          const [recResp, listResp, packsResp] = await Promise.all([
            skillMarketplaceApi
              .recommend({ botId, limit: 8 })
              .catch(() => ({ ok: false, items: [] as SkillMarketplaceSkillView[] })),
            skillMarketplaceApi.listSkills({
              botId,
              category: marketCategory === "all" ? undefined : marketCategory,
              sort: "recommended",
              page: 1,
              pageSize: 20,
            }),
            skillMarketplaceApi.listPacks(botId).catch(() => ({ ok: false, packs: [] })),
          ])

          const recItems = Array.isArray(recResp.items) ? recResp.items : []
          setRecommendedItems(
            marketCategory === "all"
              ? recItems
              : recItems.filter((item) => item.categories.includes(marketCategory))
          )
          setExploreItems(Array.isArray(listResp.items) ? listResp.items : [])
          setExplorePage(1)
          setExploreHasMore(Boolean(listResp.hasMore))

          const candidatePack = (packsResp.packs ?? []).find((pack) => {
            if (marketCategory !== "all" && pack.category !== marketCategory) return false
            return (pack.skills ?? []).some((s) => !s.installed || !s.boundToBot)
          })
          setMatchingPack(candidatePack ?? null)
        } else {
          const listResp = await skillMarketplaceApi.listSkills({
            botId,
            q: debouncedMarketQuery || undefined,
            category: marketCategory === "all" ? undefined : marketCategory,
            sort: "recommended",
            page: nextPage,
            pageSize: 20,
          })
          const nextItems = Array.isArray(listResp.items) ? listResp.items : []
          setExploreItems((prev) => (append ? [...prev, ...nextItems] : nextItems))
          setExplorePage(nextPage)
          setExploreHasMore(Boolean(listResp.hasMore))
          if (debouncedMarketQuery) {
            setRecommendedItems([])
            setMatchingPack(null)
          }
        }
      } catch {
        // 抽屉内拉取异常不崩溃，允许手动切换或重试
      } finally {
        setLoadingMarket(false)
        setLoadingMoreMarket(false)
      }
    },
    [botId, debouncedMarketQuery, marketCategory]
  )

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedMarketQuery(marketQuery.trim())
    }, 250)
    return () => window.clearTimeout(timer)
  }, [marketQuery])

  React.useEffect(() => {
    if (!pickerOpen) return
    void loadMarketData(1, false)
  }, [pickerOpen, debouncedMarketQuery, marketCategory, loadMarketData])

  function openPicker() {
    setQuery("")
    setSelectedIds(new Set())
    setMarketQuery("")
    setDebouncedMarketQuery("")
    setMarketCategory("all")
    setExpandedRowId("")
    setDrawerTab("local")
    setPickerOpen(true)
    void loadCatalog(false, true)
  }

  async function persistSkills(nextSkills: TaskBotSkillBinding[], successTitle: string) {
    if (saving) return
    setSaving(true)
    try {
      await gatewayApi.updateTaskBot(botId, { skills: nextSkills })
      toast.add({ title: successTitle, type: "success" })
      onUpdated?.()
    } catch (err) {
      toast.add({
        title: "更新技能失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setSaving(false)
    }
  }

  async function handleRemoveSkill(skillId: string) {
    const next = skills.filter((s) => s.id.toLowerCase() !== skillId.toLowerCase())
    await persistSkills(next, "已移除技能")
  }

  async function handleConfirmAddLocal() {
    if (selectedIds.size === 0) {
      setPickerOpen(false)
      return
    }
    const additions: TaskBotSkillBinding[] = []
    for (const item of catalog) {
      const key = item.id.toLowerCase()
      if (!selectedIds.has(key) || equippedIds.has(key)) continue
      additions.push({
        id: item.id,
        name: item.name,
        ...(item.description ? { description: item.description } : {}),
        path: item.path,
      })
    }
    if (additions.length === 0) {
      setPickerOpen(false)
      return
    }
    setPickerOpen(false)
    await persistSkills([...skills, ...additions], `已为 ${botName} 装备 ${additions.length} 项技能`)
  }

  async function handleBindInstalledMarketSkill(item: SkillMarketplaceSkillView) {
    const local = localInstalledMap.get((item.installedSkillId || item.id).toLowerCase())
    if (local) {
      await persistSkills(
        [
          ...skills,
          {
            id: local.id,
            name: local.name,
            ...(local.description ? { description: local.description } : {}),
            path: local.path,
          },
        ],
        `已为 ${botName} 装备「${item.name}」`
      )
      return
    }
    if (optimisticBindingId) return
    setOptimisticBindingId(item.id)
    try {
      await skillMarketplaceApi.installSkill(item.id, { bindBotIds: [botId] })
      toast.add({ title: `已为 ${botName} 装备「${item.name}」`, type: "success" })
      onUpdated?.()
    } catch (err) {
      toast.add({
        title: "绑定技能失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setOptimisticBindingId("")
    }
  }

  function handleQuickInstallPack(pack: SkillMarketplaceStarterPackView) {
    const missing = (pack.skills ?? []).filter(
      (s) => !equippedIds.has(s.id.toLowerCase()) && !s.boundToBot
    )
    if (missing.length === 0) return
    enqueueSkillInstallBatch(
      missing.map((s) => ({
        marketId: s.id,
        name: s.name,
        bindBotIds: [botId],
        openPill: true,
      }))
    )
    toast.add({
      title: `已将「${pack.name}」${missing.length} 项技能加入安装队列`,
      type: "info",
    })
  }

  const filteredCatalog = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return catalog
    return catalog.filter(
      (item) =>
        item.id.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
    )
  }, [catalog, query])

  function toggleSelect(id: string) {
    const key = id.toLowerCase()
    if (equippedIds.has(key)) return
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const recIdSet = React.useMemo(
    () => new Set(recommendedItems.map((i) => i.id)),
    [recommendedItems]
  )
  const deduplicatedExplore = React.useMemo(
    () => exploreItems.filter((item) => !recIdSet.has(item.id)),
    [exploreItems, recIdSet]
  )

  const renderMarketRow = (item: SkillMarketplaceSkillView) => {
    const task = taskMap.get(item.id)
    const key = (item.installedSkillId || item.id).toLowerCase()
    const isEquipped =
      (!item.conflict && equippedIds.has(key)) ||
      Boolean(item.boundToBot) ||
      (task?.status === "completed" && task.bindBotIds.includes(botId))
    const isQueued = task?.status === "queued"
    const isInstalling = task?.status === "installing" || optimisticBindingId === item.id
    const isFailed = task?.status === "failed"
    const isInstalledOnHost =
      Boolean(item.installed) ||
      (!item.conflict && localInstalledMap.has(key)) ||
      task?.status === "completed"
    const expanded = expandedRowId === item.id
    const repoUrl =
      item.installSpec.type === "git"
        ? safeExternalHttpsUrl(item.installSpec.repoUrl)
        : safeExternalHttpsUrl(item.homepageUrl)
    const repoLabel = formatCompactRepoLabel(repoUrl)

    return (
      <div
        key={item.id}
        className="rounded-xl tonal-surface px-3 py-2.5 text-xs transition-colors"
      >
        <div className="flex items-start justify-between gap-2.5">
          <button
            type="button"
            onClick={() => setExpandedRowId((prev) => (prev === item.id ? "" : item.id))}
            className="flex min-w-0 flex-1 items-start gap-2 text-left"
          >
            <ChevronDownIcon
              className={cn(
                "mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform",
                !expanded && "-rotate-90"
              )}
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-sm font-medium text-foreground">{item.name}</span>
              </div>
              <p className={cn("mt-0.5 text-xs text-muted-foreground", !expanded && "line-clamp-2")}>
                {item.summary}
              </p>
            </div>
          </button>
          {(item.hasScripts || Boolean(item.scriptFiles?.length)) && <IconMeta label="含脚本" tone="warning"><TerminalIcon aria-hidden /></IconMeta>}
          {item.trustLevel === "verified" && <IconMeta label="官方精选" tone="success"><ShieldCheckIcon aria-hidden /></IconMeta>}
          <div className="shrink-0">
            {isEquipped ? (
              <Button type="button" size="xs" variant="secondary" disabled>
                已装备
              </Button>
            ) : isQueued ? (
              <Button
                type="button"
                size="xs"
                variant="secondary"
                onClick={() => cancelQueuedSkillInstall(item.id)}
              >
                排队中
              </Button>
            ) : isInstalling ? (
              <Button type="button" size="xs" variant="secondary" disabled>
                <Spinner data-icon="inline-start" />
                安装中
              </Button>
            ) : isFailed ? (
              <Button
                type="button"
                size="xs"
                variant="secondary"
                className="border-destructive-border bg-destructive-soft text-destructive-foreground"
                onClick={() => requestInstall(item)}
              >
                重试
              </Button>
            ) : isInstalledOnHost ? (
              <Button
                type="button"
                size="xs"
                variant="secondary"
                onClick={() => void handleBindInstalledMarketSkill(item)}
              >
                绑定
              </Button>
            ) : (
              <Button
                type="button"
                size="xs"
                onClick={() => requestInstall(item)}
              >
                安装并绑定
              </Button>
            )}
          </div>
        </div>

        {isFailed && task?.error && (
          <p className="mt-1.5 pl-5 text-[11px] text-destructive-foreground">{task.error}</p>
        )}

        {expanded && (
          <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-border/50 pt-2 pl-5 text-[11px] text-muted-foreground">
            {repoUrl && (
              <a
                href={repoUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-mono text-foreground/80 hover:text-primary hover:underline"
              >
                <span>{repoLabel || "查看仓库"}</span>
                <ExternalLinkIcon className="size-3" />
              </a>
            )}
            {Array.isArray(item.requirements) &&
              item.requirements.map((req) => (
                <MetaText key={req}>需 {req}</MetaText>
              ))}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-foreground">已装备技能</span>
          <MetaText>{skills.length}</MetaText>
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={saving}
          onClick={openPicker}
        >
          {saving ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <PlusIcon data-icon="inline-start" />
          )}
          添加技能
        </Button>
      </div>

      {skills.length === 0 ? (
        <Empty className="rounded-xl border-0 bg-card py-8">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SparklesIcon />
            </EmptyMedia>
            <EmptyTitle className="text-sm">暂未装备专属技能</EmptyTitle>
          </EmptyHeader>
          <Button type="button" size="sm" variant="secondary" onClick={openPicker}>
            <PlusIcon data-icon="inline-start" />
            添加技能
          </Button>
        </Empty>
      ) : (
        <ItemGroup className="tonal-surface gap-0 rounded-xl px-4">
          {skills.map((skill, index) => (
            <div key={skill.id} role="listitem" className="group relative min-w-0">
              {index > 0 && <ItemSeparator className="my-0 bg-border/45" />}
              <div className={cn("flex flex-col gap-2", compact ? "py-2" : "py-3.5")}>

              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                    <SparklesIcon className="size-3.5" />
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-foreground">
                      {skill.name}
                    </div>
                    {skill.id !== skill.name && (
                      <div className="truncate font-mono text-[11px] text-muted-foreground">
                        {skill.id}
                      </div>
                    )}
                  </div>
                </div>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  disabled={saving}
                  title={`移除技能 ${skill.name}`}
                  aria-label={`移除技能 ${skill.name}`}
                  onClick={() => void handleRemoveSkill(skill.id)}
                  className="shrink-0 text-muted-foreground opacity-70 transition-opacity hover:text-destructive group-hover:opacity-100"
                >
                  <XIcon className="size-3.5" />
                </Button>
              </div>
              {skill.description && (
                <p
                  title={skill.description}
                  className="line-clamp-2 text-xs leading-relaxed text-muted-foreground"
                >
                  {skill.description}
                </p>
              )}
              {skill.note && (
                <div
                  title={skill.note}
                  className="truncate rounded-md bg-muted/60 px-2 py-1 text-[11px] text-muted-foreground"
                >
                  {skill.note}
                </div>
              )}
              </div>
            </div>
          ))}
        </ItemGroup>
      )}

      <Sheet open={pickerOpen} onOpenChange={(next) => !saving && setPickerOpen(next)}>
        <SheetContent
          side="right"
          className="flex h-full w-full flex-col gap-0 p-0 sm:max-w-[540px]"
        >
          <SheetHeader className="shrink-0 border-b border-border/70 px-5 pt-4 pb-3 pr-12">
            <SheetTitle className="text-base font-semibold">为「{botName}」添加技能</SheetTitle>
          </SheetHeader>

          <Tabs
            value={drawerTab}
            onValueChange={(next) => {
              if (next === "local" || next === "market") setDrawerTab(next)
            }}
            className="flex min-h-0 flex-1 flex-col gap-0"
          >
            <div className="shrink-0 border-b border-border/60 px-5 py-2.5">
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="local" className="text-xs tabular-nums">
                  本机已装 ({availableLocalCount})
                </TabsTrigger>
                <TabsTrigger value="market" className="gap-1.5 text-xs">
                  <StoreIcon className="size-3.5" />
                  <span>推荐与市场</span>
                </TabsTrigger>
              </TabsList>
            </div>

            <TabsContent value="local" className="mt-0 flex min-h-0 flex-1 flex-col">
              <div className="flex shrink-0 items-center gap-2 px-5 pt-3 pb-2">
                <InputGroup className="h-8 flex-1 rounded-lg bg-muted/45">
                  <InputGroupAddon align="inline-start">
                    <SearchIcon className="size-3.5" />
                  </InputGroupAddon>
                  <InputGroupInput
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="搜索本机技能…"
                    className="text-xs"
                  />
                </InputGroup>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="secondary"
                  disabled={loadingCatalog}
                  aria-label="刷新本机技能目录"
                  onClick={() => void loadCatalog(true, false)}
                >
                  <RefreshCwIcon className={cn("size-3.5", loadingCatalog && "animate-spin")} />
                </Button>
              </div>

              <ScrollArea className="min-h-0 flex-1 px-5 py-2">
                {loadingCatalog && catalog.length === 0 ? (
                  <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
                    <Spinner />
                    正在扫描本机技能目录…
                  </div>
                ) : availableLocalCount === 0 && catalog.length === 0 ? (
                  <Empty className="border-0 py-12">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <StoreIcon />
                      </EmptyMedia>
                      <EmptyTitle className="text-sm">本机暂无可装备技能</EmptyTitle>
                    </EmptyHeader>
                    <Button type="button" size="sm" onClick={() => setDrawerTab("market")}>
                      去推荐与市场挑选
                    </Button>
                  </Empty>
                ) : filteredCatalog.length === 0 ? (
                  <Empty className="border-0 py-10">
                    <EmptyHeader>
                      <EmptyTitle className="text-xs font-normal text-muted-foreground">
                        未找到匹配的技能
                      </EmptyTitle>
                    </EmptyHeader>
                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      onClick={() => setDrawerTab("market")}
                    >
                      去推荐与市场挑选
                    </Button>
                  </Empty>
                ) : (
                  <div className="flex flex-col gap-1.5 pb-3">
                    {filteredCatalog.map((item) => {
                      const key = item.id.toLowerCase()
                      const alreadyEquipped = equippedIds.has(key)
                      const checked = selectedIds.has(key)
                      return (
                        <button
                          key={item.id}
                          type="button"
                          disabled={alreadyEquipped}
                          onClick={() => toggleSelect(item.id)}
                          className={cn(
                            "flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-colors",
                            alreadyEquipped
                              ? "cursor-default bg-muted opacity-65"
                              : checked
                                ? "bg-primary/8"
                                : "bg-card hover:bg-accent/40"
                          )}
                        >
                          <span
                            className={cn(
                              "mt-0.5 grid size-4 shrink-0 place-items-center rounded border",
                              alreadyEquipped || checked
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-muted-foreground/40"
                            )}
                          >
                            {(alreadyEquipped || checked) && <CheckIcon className="size-3" />}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-sm font-medium text-foreground">
                                {item.name}
                              </span>
                              <MetaText>{SOURCE_LABELS[item.source] || item.source}</MetaText>
                              {alreadyEquipped && (
                                <StatusDot tone="success">已装备</StatusDot>
                              )}
                            </div>
                            {item.description && (
                              <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                                {item.description}
                              </p>
                            )}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                )}
              </ScrollArea>

              <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border/70 px-5 py-3">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={saving}
                  onClick={() => setPickerOpen(false)}
                >
                  取消
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={selectedIds.size === 0 || saving}
                  onClick={() => void handleConfirmAddLocal()}
                >
                  {selectedIds.size > 0 ? `装备已选（${selectedIds.size}）` : "确定"}
                </Button>
              </SheetFooter>
            </TabsContent>

            <TabsContent value="market" className="mt-0 flex min-h-0 flex-1 flex-col">
              <div className="flex shrink-0 items-center gap-2 px-5 pt-3 pb-2">
                <InputGroup className="h-8 flex-1 rounded-lg bg-muted/45">
                  <InputGroupAddon align="inline-start">
                    <SearchIcon className="size-3.5" />
                  </InputGroupAddon>
                  <InputGroupInput
                    value={marketQuery}
                    onChange={(e) => setMarketQuery(e.target.value)}
                    placeholder="搜索全部技能市场…"
                    className="text-xs"
                  />
                  {marketQuery && (
                    <InputGroupAddon align="inline-end">
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        aria-label="清空市场搜索"
                        onClick={() => setMarketQuery("")}
                      >
                        <XIcon className="size-3" />
                      </Button>
                    </InputGroupAddon>
                  )}
                </InputGroup>

                <Select
                  value={marketCategory}
                  items={MARKET_CATEGORY_ITEMS}
                  onValueChange={(next) => {
                    if (next) setMarketCategory(next as "all" | SkillMarketplaceCategory)
                  }}
                >
                  <SelectTrigger size="sm" className="w-28 text-xs" aria-label="按职能筛选">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all" className="text-xs">
                      全部职能
                    </SelectItem>
                    {SKILL_MARKETPLACE_CATEGORIES.map((cat) => (
                      <SelectItem key={cat} value={cat} className="text-xs">
                        {SKILL_MARKETPLACE_CATEGORY_LABELS[cat]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <ScrollArea className="min-h-0 flex-1 px-5 py-2">
                {loadingMarket ? (
                  <div className="flex flex-col gap-2 py-2">
                    {Array.from({ length: 4 }).map((_, idx) => (
                      <Skeleton key={idx} className="h-16 rounded-xl" />
                    ))}
                  </div>
                ) : (
                  <div className="flex flex-col gap-4 pb-4">
                    {matchingPack && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-primary/5 px-3 py-2 text-xs">
                        <div className="flex min-w-0 items-center gap-2">
                          <PackageIcon className="size-4 shrink-0 text-primary" />
                          <span className="truncate font-medium text-foreground">
                            {`${matchingPack.name} · 还差 ${(matchingPack.skills ?? []).filter((s) => !equippedIds.has(s.id.toLowerCase()) && !s.boundToBot).length} 项`}
                          </span>
                        </div>
                        <Button
                          type="button"
                          size="xs"
                          onClick={() => handleQuickInstallPack(matchingPack)}
                        >
                          一键安装并绑定
                        </Button>
                      </div>
                    )}

                    {recommendedItems.length > 0 && !debouncedMarketQuery && (
                      <div className="space-y-2">
                        <div className="text-xs font-semibold text-foreground">
                          为「{botName}」推荐
                        </div>
                        <div className="flex flex-col gap-2">
                          {recommendedItems.map(renderMarketRow)}
                        </div>
                      </div>
                    )}

                    <div className="space-y-2">
                      {!debouncedMarketQuery && (
                        <div className="text-xs font-semibold text-foreground">探索更多</div>
                      )}
                      {deduplicatedExplore.length === 0 && recommendedItems.length === 0 ? (
                        <Empty className="border-0 py-8">
                          <EmptyHeader>
                            <EmptyTitle className="text-xs font-normal text-muted-foreground">
                              没有匹配的技能
                            </EmptyTitle>
                          </EmptyHeader>
                        </Empty>
                      ) : (
                        <div className="flex flex-col gap-2">
                          {deduplicatedExplore.map(renderMarketRow)}
                        </div>
                      )}

                      {exploreHasMore && (
                        <div className="flex justify-center pt-1">
                          <Button
                            type="button"
                            size="xs"
                            variant="secondary"
                            disabled={loadingMoreMarket}
                            onClick={() => void loadMarketData(explorePage + 1, true)}
                          >
                            {loadingMoreMarket && <Spinner data-icon="inline-start" />}
                            加载更多
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </ScrollArea>

              <SheetFooter className="shrink-0 flex-row items-center justify-end border-t border-border/70 px-5 py-3">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => setPickerOpen(false)}
                >
                  关闭
                </Button>
              </SheetFooter>
            </TabsContent>
          </Tabs>
        </SheetContent>
      </Sheet>
      {pickerOpen && dialog}
      {pickerOpen && review && <SkillMarketplaceDetailDrawer
        key={review.id} bindOnly skill={review} bots={[]}
        onOpenChange={open => { if (!open) setReview(null) }}
        onOpenBindings={() => setReview(null)}
        onRequestUpdate={() => setReview(null)}
        onInstall={item => { install(item, [botId]); setReview(null) }}
      />}
    </div>
  )
}
