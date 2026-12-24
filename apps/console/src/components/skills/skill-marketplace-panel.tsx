import { Community } from "../market/community"
import { TerminalIcon } from "lucide-react"
import { IconMeta, MetaText } from "@/components/ui/tag-meta"
import { Card } from "@/components/ui/card"
import { Settings2Icon } from "lucide-react"
import { MarketSourcesDialog } from "./market-sources-dialog"
import { useMarketInstall } from "./market-install-confirm"
import { useMarketSources } from "./use-market-sources"
import { needsSkillReview, isCatalogOffline } from "@/lib/skill-marketplace-sources"
import { catalogGrid } from "@/components/catalog-controls"
import * as React from "react"
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PackageIcon,
  RefreshCwIcon,
  SearchIcon,
  ShieldCheckIcon,
  WifiOffIcon,
  XIcon,
} from "lucide-react"
import { SkillMarketplaceDetailDrawer } from "@/components/skills/skill-marketplace-detail-drawer"
import { StarterPackInstallDialog } from "@/components/skills/starter-pack-install-dialog"
import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { TaskBot } from "@/lib/gateway-api"
import { SKILL_CENTER_CHANGED_EVENT, type SkillCenterSkillView } from "@/lib/skill-center-api"
import {
  cancelQueuedSkillInstall,
  enqueueSkillInstall,
  enqueueSkillInstallBatch,
  refreshTrackedPackJobs,
  useSkillInstallQueue,
  useTrackedPackJobs,
} from "@/lib/skill-install-queue"
import {
  formatMarketplaceSyncTime,
  SKILL_MARKETPLACE_CATEGORIES,
  SKILL_MARKETPLACE_CATEGORY_LABELS,
  skillMarketplaceApi,
  type SkillMarketplaceCategory,
  type SkillMarketplaceSkillView,
  type SkillMarketplaceSort,
  type SkillMarketplaceStarterPackView,
  type SkillMarketplaceUpdateItem,
} from "@/lib/skill-marketplace-api"
import { cn } from "@/lib/utils"

const PAGE_SIZE = 24
const PACKS_COLLAPSED_STORAGE_KEY = "rcodex:skill-marketplace:packs-collapsed"

const SORT_ITEMS: Record<SkillMarketplaceSort, string> = {
  recommended: "推荐",
  popular: "热门",
  latest: "最新",
}

interface SkillMarketplacePanelProps {
  bots: TaskBot[]
  installedSkillsById: ReadonlyMap<string, SkillCenterSkillView>
  updates: SkillMarketplaceUpdateItem[]
  onOpenBindings: (installedSkillId: string) => void
  onRefreshCenter: () => void
  scrollViewportRef?: React.RefObject<HTMLElement | null>
}

function readPacksCollapsed(): boolean {
  try {
    return window.localStorage.getItem(PACKS_COLLAPSED_STORAGE_KEY) !== "0"
  } catch {
    return true
  }
}

export function SkillMarketplacePanel(props: SkillMarketplacePanelProps) {
  return <Community done={props.onRefreshCenter}><CatalogSources {...props} /></Community>
}

function CatalogSources({
  bots,
  installedSkillsById,
  updates,
  onOpenBindings,
  onRefreshCenter,
  scrollViewportRef,
}: SkillMarketplacePanelProps) {
  const [searchInput, setSearchInput] = React.useState("")
  const [debouncedQuery, setDebouncedQuery] = React.useState("")
  const market = useMarketSources()
  const { selected, revision, setWarming, setListingPending } = market
  const [sort, setSort] = React.useState<SkillMarketplaceSort>("recommended")
  const [category, setCategory] = React.useState<"all" | SkillMarketplaceCategory>("all")
  const [page, setPage] = React.useState(1)

  const [items, setItems] = React.useState<SkillMarketplaceSkillView[]>([])
  const [total, setTotal] = React.useState(0)
  const [hasMore, setHasMore] = React.useState(false)
  const [packs, setPacks] = React.useState<SkillMarketplaceStarterPackView[]>([])
  const [loading, setLoading] = React.useState(true)
  const refreshing = market.refreshing
  const [offlineBannerDismissed, setOfflineBannerDismissed] = React.useState(false)
  const [isOffline, setIsOffline] = React.useState(false)
  const [lastSyncedAt, setLastSyncedAt] = React.useState<string | undefined>(undefined)

  const [packsCollapsed, setPacksCollapsed] = React.useState<boolean>(() => readPacksCollapsed())
  const [showAllPacks, setShowAllPacks] = React.useState(false)
  const [detailSkill, setDetailSkill] = React.useState<SkillMarketplaceSkillView | null>(null)
  const [activePack, setActivePack] = React.useState<SkillMarketplaceStarterPackView | null>(null)
  const [confirmOverwriteSkill, setConfirmOverwriteSkill] =
    React.useState<SkillMarketplaceSkillView | null>(null)
  const [hoveredCancelId, setHoveredCancelId] = React.useState("")

  const queueSnapshot = useSkillInstallQueue()
  const { install, dialog } = useMarketInstall(queueSnapshot.tasks)
  const trackedPackJobs = useTrackedPackJobs()
  React.useEffect(() => {
    refreshTrackedPackJobs()
  }, [])
  const taskMap = React.useMemo(
    () => new Map(queueSnapshot.tasks.map((t) => [t.marketId, t])),
    [queueSnapshot.tasks]
  )

  const listing = React.useRef<AbortController | null>(null)

  // 搜索防抖 250ms，输入变更后回到第 1 页
  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim())
      setPage(1)
    }, 250)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  // 技能包与列表互不阻塞，搜索、翻页及源预热均不重拉技能包。
  const [packsVersion, refreshPacks] = React.useReducer(n => n + 1, 0)
  React.useEffect(() => {
    const controller = new AbortController()
    void skillMarketplaceApi.listPacks(undefined, controller.signal).then(resp => {
      if (!controller.signal.aborted) setPacks(resp.packs)
    }).catch(() => {})
    return () => controller.abort()
  }, [packsVersion])

  const loadMarket = React.useCallback(async (opts?: { silent?: boolean }) => {
    listing.current?.abort()
    const controller = new AbortController()
    listing.current = controller
    setListingPending(true)
    if (!opts?.silent) setLoading(true)
    try {
      const resp = await skillMarketplaceApi.listSkills({
        q: debouncedQuery, category, sourceId: selected, trustLevel: "all", sort, page, pageSize: PAGE_SIZE,
      }, controller.signal)
      if (controller.signal.aborted) return
      setWarming(Boolean(resp.sourcesSummary?.some(s => s.syncing)))
      setItems(resp.items)
      setTotal(resp.total)
      setHasMore(resp.hasMore)
      setIsOffline(isCatalogOffline(resp))
      setLastSyncedAt(resp.lastSyncedAt)
    } catch {
      if (controller.signal.aborted) return
      if (!opts?.silent) { setItems([]); setTotal(0); setHasMore(false) }
      setIsOffline(true)
      setOfflineBannerDismissed(false)
    } finally {
      if (!controller.signal.aborted) {
        setListingPending(false)
        setLoading(false)
      }
    }
  }, [debouncedQuery, category, selected, sort, page, setWarming, setListingPending])

  React.useEffect(() => {
    void loadMarket()
    return () => { listing.current?.abort() }
  }, [loadMarket])
  const reloadCatalog = React.useEffectEvent(() => void loadMarket({ silent: true }))
  React.useEffect(() => {
    if (revision) reloadCatalog()
  }, [revision])
  React.useEffect(() => { setPage(1) }, [selected])

  React.useEffect(() => {
    const onChanged = () => {
      refreshPacks()
      void loadMarket({ silent: true })
    }
    window.addEventListener(SKILL_CENTER_CHANGED_EVENT, onChanged)
    return () => window.removeEventListener(SKILL_CENTER_CHANGED_EVENT, onChanged)
  }, [loadMarket])

  const togglePacksCollapsed = () => {
    setPacksCollapsed((prev) => {
      const next = !prev
      try {
        window.localStorage.setItem(PACKS_COLLAPSED_STORAGE_KEY, next ? "1" : "0")
      } catch {
        // 忽略本地存储写入失败
      }
      return next
    })
  }

  const handlePageChange = (nextPage: number) => {
    setPage(nextPage)
    const target = scrollViewportRef?.current
    if (target) {
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
      target.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" })
    }
  }

  const triggerSkillUpdate = (skill: SkillMarketplaceSkillView) => {
    const localSkill =
      installedSkillsById.get(skill.installedSkillId || skill.id) ??
      installedSkillsById.get(skill.id)
    if (
      localSkill &&
      (localSkill.source === "local" ||
        localSkill.source === "adopted" ||
        localSkill.source === "custom")
    ) {
      setConfirmOverwriteSkill(skill)
      return
    }
    enqueueSkillInstall({
      marketId: skill.id,
      name: skill.name,
      mode: "update",
    })
  }

  const updateIdSet = React.useMemo(
    () => new Set(updates.map((u) => u.marketId || u.skillId)),
    [updates]
  )

  const handleBatchUpdateAll = () => {
    if (updates.length === 0) return
    enqueueSkillInstallBatch(
      updates.map((u) => ({
        marketId: u.marketId || u.skillId,
        name: u.name,
        mode: "update" as const,
        openPill: true,
      }))
    )
  }

  const visiblePacks = React.useMemo(() => {
    if (category !== "all") {
      return packs.filter((p) => p.category === category)
    }
    return showAllPacks ? packs : packs.slice(0, 3)
  }, [packs, category, showAllPacks])

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const showStarterPacks = !selected && !debouncedQuery && page === 1 && visiblePacks.length > 0

  return (
    <div className="space-y-3">
      {/* 第 1 层：检索与筛选工具条 */}
      <div className="tonal-surface flex flex-wrap items-center justify-between gap-2.5 rounded-xl p-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <InputGroup className="h-8 w-full sm:w-60">
            <InputGroupAddon align="inline-start">
              <SearchIcon className="size-3.5" />
            </InputGroupAddon>
            <InputGroupInput
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="搜索技能市场…"
              className="text-xs"
            />
            {searchInput && (
              <InputGroupAddon align="inline-end">
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label="清空搜索"
                  onClick={() => setSearchInput("")}
                >
                  <XIcon className="size-3" />
                </Button>
              </InputGroupAddon>
            )}
          </InputGroup>

          <Select value={selected} items={market.options} onValueChange={value => {
            if (value !== null) { market.select(value); setPage(1) }
          }}>
            <SelectTrigger size="sm" className="w-40 text-xs" aria-label="市场源"><SelectValue /></SelectTrigger>
            <SelectContent>
              {Object.entries(market.options).map(([id, name]) =>
                <SelectItem key={id} value={id}>{name}</SelectItem>)}
            </SelectContent>
          </Select>

          <Select
            value={sort}
            items={SORT_ITEMS}
            onValueChange={(next) => {
              if (next === "recommended" || next === "popular" || next === "latest") {
                setSort(next)
                setPage(1)
              }
            }}
          >
            <SelectTrigger size="sm" className="w-24 text-xs" aria-label="排序方式">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="recommended" className="text-xs">
                推荐
              </SelectItem>
              <SelectItem value="popular" className="text-xs">
                热门
              </SelectItem>
              <SelectItem value="latest" className="text-xs">
                最新
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="ml-auto flex items-center gap-2">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                disabled={refreshing}
                aria-label="刷新市场目录"
                onClick={() => void market.refresh()}
              />
            }
          >
            <RefreshCwIcon className={cn("size-3.5", refreshing && "animate-spin")} />
          </TooltipTrigger>
          <TooltipContent>{formatMarketplaceSyncTime(lastSyncedAt)}</TooltipContent>
        </Tooltip>
        <Button variant="secondary" size="sm" className="relative" onClick={() => market.setOpen(true)}>
          <Settings2Icon data-icon="inline-start" />管理市场源
          {(market.error || market.failed.length > 0) && <span aria-label="同步失败" className="absolute -top-1 -right-1 size-2 rounded-full bg-destructive" />}
        </Button>
        </div>
      </div>
      <MarketSourcesDialog open={market.open} onOpenChange={market.setOpen} changed={market.changed}
        sources={market.sources} limit={market.limit} error={market.error} />
      {market.syncing && <div role="status" className="flex items-center gap-1 text-xs text-muted-foreground"><Spinner />同步中…</div>}
      {!isOffline && (market.error || market.failed.length > 0) && (
        <Alert variant="warning"><AlertDescription className="flex flex-wrap items-center gap-2 text-xs">
          <span className="min-w-0 flex-1 break-all">{market.error || (market.failed[0]?.name + " · " + "部分市场同步失败，当前展示缓存列表")}</span>
          <Button size="xs" variant="secondary" disabled={refreshing} onClick={() => market.error ? market.changed() : void market.refresh()}>重试</Button>
          <Button size="xs" variant="secondary" onClick={() => market.setOpen(true)}>管理市场源</Button>
        </AlertDescription></Alert>
      )}

      {/* 第 2 层：8 大职能频道横向胶囊 */}
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="职能频道">
        <button
          type="button"
          onClick={() => {
            setCategory("all")
            setPage(1)
          }}
          className={cn(
            "h-7 rounded-full px-2.5 text-xs font-medium transition-colors",
            category === "all"
              ? "bg-primary text-primary-foreground"
              : "bg-secondary text-muted-foreground hover:bg-accent hover:text-foreground"
          )}
        >
          全部
        </button>
        {SKILL_MARKETPLACE_CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => {
              setCategory(cat)
              setPage(1)
            }}
            className={cn(
              "h-7 rounded-full px-2.5 text-xs font-medium transition-colors",
              category === cat
                ? "bg-primary text-primary-foreground"
                : "bg-secondary text-muted-foreground hover:bg-accent hover:text-foreground"
            )}
          >
            {SKILL_MARKETPLACE_CATEGORY_LABELS[cat]}
          </button>
        ))}
      </div>

      {/* 离线降级横幅 / 可更新提示条 */}
      {isOffline && !offlineBannerDismissed && (
        <Alert variant="info">
          <WifiOffIcon />
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span>当前为离线目录，浏览不受影响；安装需恢复网络</span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="secondary"
                onClick={() => void market.refresh()}
              >
                重试
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label="关闭离线提示"
                onClick={() => setOfflineBannerDismissed(true)}
              >
                <XIcon className="size-3.5" />
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}

      {updates.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-primary/5 px-3.5 py-2 text-xs">
          <span className="font-medium text-foreground tabular-nums">
            有 {updates.length} 项已安装技能可更新
          </span>
          <Button type="button" size="xs" variant="secondary" onClick={handleBatchUpdateAll}>
            全部更新
          </Button>
        </div>
      )}

      {/* 第 3 层：职能技能包精选区（仅无搜索词且第 1 页显示） */}
      {showStarterPacks && (
        <section className="rounded-xl tonal-surface px-3">
          <div className="flex h-10 items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <PackageIcon className="size-4 text-primary" />
              <span className="text-xs font-semibold text-foreground">职能技能包</span>
              <MetaText>{packs.length} 套</MetaText>
            </div>
            <div className="flex items-center gap-1.5">
              {category === "all" && packs.length > 3 && !packsCollapsed && (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => setShowAllPacks((prev) => !prev)}
                >
                  {showAllPacks ? "收起" : `展开全部 ${packs.length} 个技能包`}
                </Button>
              )}
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-expanded={!packsCollapsed}
                aria-label={packsCollapsed ? "展开技能包" : "折叠技能包"}
                onClick={togglePacksCollapsed}
              >
                <ChevronDownIcon
                  className={cn(
                    "size-3.5 transition-transform",
                    packsCollapsed && "-rotate-90"
                  )}
                />
              </Button>
            </div>
          </div>

          {!packsCollapsed && (
            <div
              className={cn(catalogGrid, "pb-3")}
            >
              {visiblePacks.map((pack) => {
                const packSkills = pack.skills ?? []
                const totalCount = pack.totalCount ?? pack.skillIds.length
                const installedCount =
                  pack.installedCount ??
                  packSkills.filter((s) => s.installed).length
                const missingCount = Math.max(0, totalCount - installedCount)
                const trackedJob = trackedPackJobs[pack.id]
                const isPackRunning = trackedJob?.status === "running"

                return (
                  <div
                    key={pack.id}
                    className="flex flex-col justify-between gap-2 rounded-xl bg-muted/60 p-3"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-semibold text-foreground">
                          {pack.name}
                        </span>
                        <MetaText>{totalCount} 项</MetaText>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {(packSkills.length > 0
                          ? packSkills.map((s) => s.name)
                          : pack.skillIds
                        )
                          .slice(0, 3)
                          .map((label) => (
                            <span
                              key={label}
                              className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground"
                            >
                              {label}
                            </span>
                          ))}
                        {totalCount > 3 && (
                          <span className="px-1 py-0.5 text-[11px] text-muted-foreground tabular-nums">
                            +{totalCount - 3}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] text-muted-foreground tabular-nums">
                        已装 {installedCount}/{totalCount}
                      </span>
                      {isPackRunning && trackedJob ? (
                        <Button
                          type="button"
                          size="xs"
                          variant="secondary"
                          onClick={() => setActivePack(pack)}
                        >
                          <Spinner data-icon="inline-start" />
                          {`安装中 ${trackedJob.completed}/${trackedJob.total}`}
                        </Button>
                      ) : missingCount > 0 ? (
                        <Button
                          type="button"
                          size="xs"
                          onClick={() => setActivePack(pack)}
                        >
                          一键安装 ({missingCount})
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="xs"
                          variant="secondary"
                          onClick={() => setActivePack(pack)}
                        >
                          已全部安装
                        </Button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>
      )}

      {/* 第 4 层：市场技能卡片网格与分页 */}
      {loading ? (
        <div className={catalogGrid}>
          {Array.from({ length: 6 }).map((_, idx) => (
            <Skeleton key={idx} className="h-32 rounded-xl" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <Empty className="border-0 tonal-surface py-12">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SearchIcon />
            </EmptyMedia>
            <EmptyTitle>没有匹配的技能</EmptyTitle>
          </EmptyHeader>
          <EmptyContent className="flex-row flex-wrap justify-center gap-2">
            {selected && (
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  market.select("")
                  setPage(1)
                }}
              >
                在全部市场中搜索
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant={selected ? "secondary" : "default"}
              onClick={() => {
                setSearchInput("")
                setDebouncedQuery("")
                setCategory("all")
                market.select("")
                setPage(1)
              }}
            >
              重置筛选
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <>
          <div className={catalogGrid}>
            {items.map((item) => {
              const task = taskMap.get(item.id)
              const isQueued = task?.status === "queued"
              const isInstalling = task?.status === "installing"
              const isFailed = task?.status === "failed"
              const isInstalled =
                Boolean(item.installed) ||
                (!item.conflict && !item.sourceId && installedSkillsById.has(item.id)) ||
                (!item.conflict && task?.status === "completed")
              const hasUpdate =
                (Boolean(item.updateAvailable) || updateIdSet.has(item.id)) &&
                !isQueued &&
                !isInstalling

              return (
                <Card
                  variant="surface"
                  key={item.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setDetailSkill(item)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault()
                      setDetailSkill(item)
                    }
                  }}
                  className="group flex cursor-pointer flex-col justify-between gap-2 rounded-xl p-3 text-left transition-colors hover:bg-accent"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 flex-1 items-center gap-1.5">
                        <span className="truncate text-sm font-semibold text-foreground">
                          {item.name}
                        </span>
                        <IconMeta
                          label={item.trustLevel === "verified" ? "官方精选" : item.trustLevel === "custom" ? "自定义" : "社区"}
                          tone={item.trustLevel === "verified" ? "success" : "muted"}
                        >
                          {item.trustLevel === "verified" ? <ShieldCheckIcon aria-hidden /> : <PackageIcon aria-hidden />}
                        </IconMeta>
                      </div>

                      <div
                        className="shrink-0"
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                      >
                        {isQueued ? (
                          <Button
                            type="button"
                            size="xs"
                            variant="secondary"
                            onMouseEnter={() => setHoveredCancelId(item.id)}
                            onMouseLeave={() => setHoveredCancelId("")}
                            onClick={() => cancelQueuedSkillInstall(item.id)}
                          >
                            {hoveredCancelId === item.id ? "取消" : "排队中"}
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
                            onClick={() => task.mode === "update" ? triggerSkillUpdate(item) : needsSkillReview(item) ? setDetailSkill(item) : install(item, task.bindBotIds)}
                          >
                            重试
                          </Button>
                        ) : hasUpdate ? (
                          <Button
                            type="button"
                            size="xs"
                            variant="secondary"
                            className="border-primary/40 text-primary"
                            onClick={() => triggerSkillUpdate(item)}
                          >
                            更新
                          </Button>
                        ) : isInstalled ? (
                          <Button type="button" size="xs" variant="secondary" disabled>
                            已安装
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            size="xs"
                            disabled={isOffline && item.trustLevel !== "verified"}
                            onClick={() => needsSkillReview(item) ? setDetailSkill(item) : install(item)}
                          >
                            安装
                          </Button>
                        )}
                      </div>
                    </div>

                    <p className="line-clamp-2 h-9 text-xs leading-[18px] text-muted-foreground">
                      {item.summary}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <MetaText>{[item.sourceName, ...item.categories.slice(0, 1).map(cat => SKILL_MARKETPLACE_CATEGORY_LABELS[cat] ?? cat)].filter(Boolean).join(" · ")}</MetaText>
                    {(item.hasScripts || Boolean(item.scriptFiles?.length)) && <IconMeta label="含脚本" tone="warning"><TerminalIcon aria-hidden /></IconMeta>}
                  </div>
                </Card>
              )
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3 text-xs text-muted-foreground">
            <span className="tabular-nums">
              共 {total} 项 · 第 {page} / {totalPages} 页
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="secondary"
                disabled={page <= 1}
                onClick={() => handlePageChange(Math.max(1, page - 1))}
              >
                <ChevronLeftIcon data-icon="inline-start" className="size-3.5" />
                上一页
              </Button>
              <Button
                type="button"
                size="xs"
                variant="secondary"
                disabled={!hasMore && page >= totalPages}
                onClick={() => handlePageChange(page + 1)}
              >
                下一页
                <ChevronRightIcon data-icon="inline-end" className="size-3.5" />
              </Button>
            </div>
          </div>
        </>
      )}

      {dialog}
      <SkillMarketplaceDetailDrawer
        key={detailSkill?.id}
        onInstall={install}
        skill={detailSkill}
        offline={isOffline}
        bots={bots}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setDetailSkill(null)
        }}
        onOpenBindings={onOpenBindings}
        onRequestUpdate={triggerSkillUpdate}
      />

      <StarterPackInstallDialog
        pack={activePack}
        bots={bots}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setActivePack(null)
        }}
        onCompleted={onRefreshCenter}
      />

      <ConfirmAlertDialog
        open={Boolean(confirmOverwriteSkill)}
        onOpenChange={(next) => {
          if (!next) setConfirmOverwriteSkill(null)
        }}
        title={
          confirmOverwriteSkill
            ? `确认更新「${confirmOverwriteSkill.name}」？`
            : "确认更新技能？"
        }
        description="该技能可能在本地修改过，更新后将覆盖本地内容，原绑定范围与智能体关联将保留。"
        confirmLabel="覆盖更新"
        onConfirm={() => {
          if (!confirmOverwriteSkill) return
          const target = confirmOverwriteSkill
          setConfirmOverwriteSkill(null)
          enqueueSkillInstall({
            marketId: target.id,
            name: target.name,
            mode: "update",
          })
        }}
      />
    </div>
  )
}
