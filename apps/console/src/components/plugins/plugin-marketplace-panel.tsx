import { Community } from "../market/community"
import { TrustIcon, PluginFeatures, summaryIcon } from "@/components/plugins/plugin-meta"
import { MetaText } from "@/components/ui/tag-meta"
import { Card } from "@/components/ui/card"
import { catalogGrid, CatalogSearch, useCatalogQuery } from "@/components/catalog-controls"
import * as React from "react"
import {
  AlertTriangleIcon,
  ArrowUpCircleIcon,
  CheckIcon,
  DownloadIcon,
  ExternalLinkIcon,
  PlusIcon,
  RefreshCwIcon,
  Settings2Icon,
  ShieldCheckIcon,
  StoreIcon,
  Trash2Icon,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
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
import { toast } from "@/components/ui/toast"
import {
  formatPluginCapabilityLabel,
  isHighRiskPluginCapability,
  pluginsApi,
  type PluginCatalogItem,
  type PluginMarketplaceSource,
  type PluginView,
} from "@/lib/plugins-api"

interface PluginMarketplacePanelProps {
  installedPlugins: PluginView[]
  onInstalledPlugin?: (plugin?: PluginView) => void
  onSwitchToInstalled?: (pluginId?: string) => void
}

const CATEGORY_FILTERS = [
  { id: "all", label: "全部" },
  { id: "file-viewer", label: "文件预览" },
  { id: "workflow", label: "协作效率" },
  { id: "notify", label: "消息通知" },
  { id: "developer", label: "研发工具" },
]

function isSafeHttpUrl(url?: string): boolean {
  if (!url) return false
  return /^https?:\/\//i.test(url.trim())
}

/** 社区与官方插件市场面板：支持多市场源切换、离线缓存降级提示与 480px 详情抽屉。 */
export function PluginMarketplacePanel(props: PluginMarketplacePanelProps) {
  return <Community installed={props.installedPlugins} done={id=>props.onSwitchToInstalled?.(id)}><CatalogSources {...props} /></Community>
}

function CatalogSources({
  installedPlugins,
  onInstalledPlugin,
  onSwitchToInstalled,
}: PluginMarketplacePanelProps) {
  const [loading, setLoading] = React.useState(true)
  const [markets, setMarkets] = React.useState<PluginMarketplaceSource[]>([])
  const [items, setItems] = React.useState<PluginCatalogItem[]>([])
  const [staleMarkets, setStaleMarkets] = React.useState<Array<{ id: string; name: string; error?: string }>>([])

  const [marketFilter, setMarketFilter] = React.useState("all")

  const marketItems = React.useMemo(
    () => [
      { value: "all", label: "全部市场源" },
      ...markets.map((m) => ({
        value: m.id,
        label: m.name || m.id,
      })),
    ],
    [markets]
  )
  const [categoryFilter, setCategoryFilter] = React.useState("all")
  const [query, setQuery] = React.useState("")

  const [detailItem, setDetailItem] = React.useState<PluginCatalogItem | null>(null)
  const [installingId, setInstallingId] = React.useState<string | null>(null)
  const [retryingSync, setRetryingSync] = React.useState(false)

  // 管理市场源弹窗状态
  const [manageOpen, setManageOpen] = React.useState(false)
  const [newMarketName, setNewMarketName] = React.useState("")
  const [newMarketUrl, setNewMarketUrl] = React.useState("")
  const [newMarketRef, setNewMarketRef] = React.useState("")
  const [marketError, setMarketError] = React.useState("")
  const [addingMarket, setAddingMarket] = React.useState(false)
  const [marketActionId, setMarketActionId] = React.useState<string | null>(null)

  const installedById = React.useMemo(() => {
    const map = new Map<string, PluginView>()
    for (const p of installedPlugins) {
      map.set(p.id, p)
    }
    return map
  }, [installedPlugins])

  const search = useCatalogQuery(query)
  const requestId = React.useRef(0)
  const loadMarketData = React.useCallback(async () => {
    const id = ++requestId.current
    setLoading(true)
    try {
      const [mkResp, catResp] = await Promise.all([
        pluginsApi.listMarketplaces().catch(() => ({ ok: false, items: [] as PluginMarketplaceSource[] })),
        pluginsApi
          .getMarketplaceCatalog({
            marketId: marketFilter,
            category: categoryFilter,
            q: search.trim() || undefined,
          })
          .catch(() => ({ ok: false, items: [] as PluginCatalogItem[], staleMarkets: [] })),
      ])
      if (id !== requestId.current) return
      setMarkets(Array.isArray(mkResp.items) ? mkResp.items : [])
      setItems(Array.isArray(catResp.items) ? catResp.items : [])
      setStaleMarkets(Array.isArray(catResp.staleMarkets) ? catResp.staleMarkets : [])
    } finally {
      if (id === requestId.current) setLoading(false)
    }
  }, [marketFilter, categoryFilter, search])

  React.useEffect(() => {
    void loadMarketData()
  }, [loadMarketData])

  const hasStale = staleMarkets.length > 0 || markets.some((m) => m.stale)

  async function handleRetrySync() {
    if (retryingSync) return
    setRetryingSync(true)
    try {
      const targets = staleMarkets.length > 0 ? staleMarkets.map((m) => m.id) : markets.map((m) => m.id)
      const results = await Promise.allSettled(targets.map(id => pluginsApi.refreshMarketplace(id)))
      await loadMarketData()
      if (results.some(result => result.status === "rejected")) {
        toast.add({ title: "同步失败", type: "error" })
      } else {
        toast.add({ title: "已重新同步市场索引", type: "success" })
      }
    } finally {
      setRetryingSync(false)
    }
  }

  async function handleInstallOrUpdate(item: PluginCatalogItem) {
    if (installingId) return
    const installed = installedById.get(item.id)
    setInstallingId(item.id)
    try {
      if (installed && (item.hasUpdate || installed.hasUpdate)) {
        const resp = await pluginsApi.updatePlugin(installed.id)
        onInstalledPlugin?.(resp.plugin)
        toast.add({
          title: `已升级「${item.name}」`,
          description: resp.plugin?.needsPermissionConfirm ? "新版本包含新增权限，请在已安装页确认。" : undefined,
          type: "success",
        })
        setDetailItem(null)
        onSwitchToInstalled?.(item.id)
      } else {
        const resp = await pluginsApi.installGit({
          repoUrl: item.repoUrl,
          ref: item.ref,
          marketplaceId: item.marketId,
        })
        onInstalledPlugin?.(resp.plugin)
        toast.add({
          title: `已安装「${item.name}」`,
          description: "可在「已安装」中完成配置或确认权限后启用。",
          type: "success",
        })
        setDetailItem(null)
        onSwitchToInstalled?.(resp.plugin?.id || item.id)
      }
    } catch (err) {
      toast.add({
        title: installed ? "升级失败" : "安装失败",
        description: err instanceof Error ? err.message : "请检查网络或插件来源",
        type: "error",
      })
    } finally {
      setInstallingId(null)
    }
  }

  async function handleAddMarket(e: React.FormEvent) {
    e.preventDefault()
    if (addingMarket) return
    const trimmedUrl = newMarketUrl.trim()
    if (!trimmedUrl || !/^(https:\/\/|ssh:\/\/|git@)/i.test(trimmedUrl)) {
      setMarketError("请输入 https://、ssh:// 或 git@ 开头的市场 Git 仓库地址")
      return
    }
    setMarketError("")
    setAddingMarket(true)
    try {
      await pluginsApi.addMarketplace({
        name: newMarketName.trim() || undefined,
        url: trimmedUrl,
        ref: newMarketRef.trim() || undefined,
      })
      setNewMarketName("")
      setNewMarketUrl("")
      setNewMarketRef("")
      await loadMarketData()
      toast.add({ title: "已添加插件市场源", type: "success" })
    } catch (err) {
      setMarketError(err instanceof Error ? err.message : "添加市场源失败")
    } finally {
      setAddingMarket(false)
    }
  }

  async function handleRefreshMarket(marketId: string) {
    setMarketActionId(marketId)
    try {
      await pluginsApi.refreshMarketplace(marketId)
      await loadMarketData()
      toast.add({ title: "已刷新市场索引", type: "success" })
    } catch (err) {
      toast.add({
        title: "刷新失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setMarketActionId(null)
    }
  }

  async function handleRemoveMarket(marketId: string) {
    setMarketActionId(marketId)
    try {
      await pluginsApi.removeMarketplace(marketId)
      if (marketFilter === marketId) setMarketFilter("all")
      await loadMarketData()
      toast.add({ title: "已移除市场源", type: "success" })
    } catch (err) {
      toast.add({
        title: "移除失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setMarketActionId(null)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {/* 顶部工具条：市场源筛选 + 搜索 + 分类 + 管理市场源 */}
      <div className="tonal-surface flex flex-wrap items-center justify-between gap-2.5 rounded-xl p-3">
        <div className="flex flex-wrap items-center gap-2">
          <CatalogSearch value={query} onChange={setQuery} placeholder="搜索插件名称、作者或能力…" />

          <Select
            value={marketFilter}
            items={marketItems}
            onValueChange={(next) => {
              if (next) setMarketFilter(next)
            }}
          >
            <SelectTrigger className="h-8 w-40 text-xs">
              <SelectValue placeholder="全部市场源" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部市场源</SelectItem>
              {markets.map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {m.name || m.id}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>


        </div>

        <div className="flex gap-2">
        <Button size="icon-sm" variant="ghost" aria-label="刷新市场目录" disabled={retryingSync} onClick={() => void handleRetrySync()}><RefreshCwIcon /></Button>
        <Button size="sm" variant="secondary" onClick={() => setManageOpen(true)}
        >
          <Settings2Icon data-icon="inline-start" />
          管理市场源
        </Button>
      </div>

      </div>
      <div className="flex flex-wrap items-center gap-1 [&_button]:h-7 [&_button]:rounded-full">
            {CATEGORY_FILTERS.map((cat) => (
              <Button
                key={cat.id}
                type="button"
                size="xs"
                variant={categoryFilter === cat.id ? "default" : "secondary"}
                onClick={() => setCategoryFilter(cat.id)}
              >
                {cat.label}
              </Button>
            ))}
          </div>
      {/* 缓存降级提示条 */}
      {hasStale && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning-foreground">
          <div className="flex items-center gap-1.5">
            <AlertTriangleIcon className="size-3.5 shrink-0" />
            <span>部分市场同步失败，当前展示缓存列表</span>
          </div>
          <Button
            type="button"
            size="xs"
            variant="secondary"
            disabled={retryingSync}
            onClick={() => void handleRetrySync()}
          >
            {retryingSync ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <RefreshCwIcon data-icon="inline-start" />
            )}
            重试同步
          </Button>
        </div>
      )}

      {/* 目录卡片栅格 */}
      {loading ? (
        <div className={catalogGrid}>
          <Skeleton className="h-32 w-full rounded-xl" />
          <Skeleton className="h-32 w-full rounded-xl" />
          <Skeleton className="h-32 w-full rounded-xl" />
          <Skeleton className="h-32 w-full rounded-xl" />
        </div>
      ) : items.length === 0 ? (
        <Empty className="border-0 tonal-surface py-12">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <StoreIcon />
            </EmptyMedia>
            <EmptyTitle>暂无匹配的社区插件</EmptyTitle>
            <EmptyDescription>
              {query.trim() || categoryFilter !== "all"
                ? "请尝试更换筛选条件，或前往「管理市场源」刷新索引。"
                : "可通过「管理市场源」接入社区或团队内部插件仓库索引。"}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button type="button" size="sm" variant="secondary" onClick={() => setManageOpen(true)}>
              管理市场源
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <div className={catalogGrid}>
          {items.map((item) => {
            const installed = installedById.get(item.id)
            const hasUpdate = Boolean(
              installed && (item.hasUpdate || (installed.version && installed.version !== item.version))
            )
            const incompatible = item.compatible === false
            const isVerified = item.trustTier === "verified" || item.verified

            return (
              <Card
                variant="surface"
                key={`${item.marketId || "default"}-${item.id}`}
                className="flex flex-col justify-between gap-2 rounded-xl p-3 transition-colors hover:bg-accent"
              >
                <div className="flex flex-col gap-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setDetailItem(item)}
                          className="cursor-pointer truncate text-left text-sm font-semibold text-foreground hover:underline"
                        >
                          {item.name}
                        </button>
                        <span className="max-w-16 truncate font-mono tabular-nums text-[11px] text-muted-foreground">
                          v{item.version}
                        </span>
                        <TrustIcon tier={isVerified ? "verified" : "community"} />
                        {incompatible && (
                          <Badge variant="destructive" className="h-5 px-1.5 text-[11px]">
                            需升级网关
                          </Badge>
                        )}
                      </div>
                      {(item.author || item.marketName) && (
                        <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                          {[item.author, item.marketName].filter(Boolean).join(" · ")}
                        </div>
                      )}
                    </div>

                    {installed ? (
                      hasUpdate ? (
                        <Button
                          type="button"
                          size="xs"
                          variant="secondary"
                          disabled={Boolean(installingId) || incompatible}
                          onClick={() => void handleInstallOrUpdate(item)}
                        >
                          {installingId === item.id ? (
                            <Spinner data-icon="inline-start" />
                          ) : (
                            <ArrowUpCircleIcon data-icon="inline-start" />
                          )}
                          升级
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="xs"
                          variant="secondary"
                          onClick={() => onSwitchToInstalled?.(item.id)}
                        >
                          <CheckIcon data-icon="inline-start" />
                          已安装
                        </Button>
                      )
                    ) : (
                      <Button
                        type="button"
                        size="xs"
                        disabled={Boolean(installingId) || incompatible}
                        onClick={() => void handleInstallOrUpdate(item)}
                      >
                        {installingId === item.id ? (
                          <Spinner data-icon="inline-start" />
                        ) : (
                          <DownloadIcon data-icon="inline-start" />
                        )}
                        安装
                      </Button>
                    )}
                  </div>

                  {item.description && (
                    <p className="line-clamp-2 h-9 text-xs leading-[18px] text-muted-foreground">
                      {item.description}
                    </p>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-border/50 pt-2">
                  <PluginFeatures
                    permissions={item.capabilities}
                    allowlist={item.networkEgressAllowlist}
                    features={(item.contributesSummary ?? []).map(label => ({ label, icon: summaryIcon(label) }))}
                  />
                  <button
                    type="button"
                    onClick={() => setDetailItem(item)}
                    className="shrink-0 cursor-pointer text-[11px] font-medium text-muted-foreground hover:text-foreground"
                  >
                    查看详情
                  </button>
                </div>
              </Card>
            )
          })}
        </div>
      )}

      {/* 右侧 480px 详情抽屉 */}
      <Sheet
        open={Boolean(detailItem)}
        onOpenChange={(next) => {
          if (!next) setDetailItem(null)
        }}
      >
        <SheetContent className="tonal-form bg-background flex w-full flex-col sm:max-w-[480px]">
          {detailItem && (() => {
            const installed = installedById.get(detailItem.id)
            const hasUpdate = Boolean(
              installed && (detailItem.hasUpdate || (installed.version && installed.version !== detailItem.version))
            )
            const incompatible = detailItem.compatible === false
            const isVerified = detailItem.trustTier === "verified" || detailItem.verified
            const caps = detailItem.capabilities ?? []

            return (
              <>
                <SheetHeader className="border-b border-border/60 pb-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <SheetTitle className="text-base">{detailItem.name}</SheetTitle>
                    <span className="font-mono text-xs text-muted-foreground">
                      v{detailItem.version}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs text-muted-foreground">
                    <TrustIcon tier={isVerified ? "verified" : "community"} />
                    {detailItem.author && <span>作者：{detailItem.author}</span>}
                    {detailItem.marketName && <span>· {detailItem.marketName}</span>}
                  </div>
                </SheetHeader>

                <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 py-4 text-xs">
                  {incompatible && (
                    <div className="rounded-lg bg-destructive/10 px-3 py-2 text-destructive">
                      {detailItem.engines?.gateway
                        ? `需要网关版本 ${detailItem.engines.gateway}，当前版本暂不兼容。`
                        : "当前网关版本暂不兼容此插件。"}
                    </div>
                  )}

                  {detailItem.description && (
                    <p className="leading-relaxed text-foreground/90">{detailItem.description}</p>
                  )}

                  {(detailItem.contributesSummary?.length ?? 0) > 0 && (
                    <div className="flex flex-col gap-1.5">
                      <div className="font-medium text-foreground">提供扩展能力</div>
                      <div className="flex flex-wrap gap-1.5">
                        {detailItem.contributesSummary!.map((s) => (
                          <MetaText key={s}>{s}</MetaText>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center gap-1.5 font-medium text-foreground">
                      <ShieldCheckIcon className="size-3.5 text-primary" />
                      <span>声明权限清单</span>
                    </div>
                    {caps.length === 0 ? (
                      <div className="rounded-lg bg-muted/60 px-3 py-2 text-muted-foreground">
                        无敏感系统权限声明
                      </div>
                    ) : (
                      <div className="flex flex-col gap-1">
                        {caps.map((cap) => (
                          <div
                            key={cap}
                            className="flex items-center justify-between gap-2 rounded-md bg-muted/60 px-2.5 py-1.5"
                          >
                            <span>{formatPluginCapabilityLabel(cap, detailItem.networkEgressAllowlist)}</span>
                            {isHighRiskPluginCapability(cap) && (
                              <Badge variant="warning" className="h-4 px-1 text-[10px]">
                                高权限
                              </Badge>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {isSafeHttpUrl(detailItem.homepage) && (
                    <div>
                      <a
                        href={detailItem.homepage}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-primary hover:underline"
                      >
                        <ExternalLinkIcon className="size-3.5" />
                        查看插件主页与文档
                      </a>
                    </div>
                  )}
                </div>

                <SheetFooter className="border-t border-border/60 px-4 py-3">
                  <Button
                    type="button"
                    className="w-full"
                    disabled={
                      Boolean(installingId) ||
                      incompatible ||
                      (Boolean(installed) && !hasUpdate)
                    }
                    onClick={() => void handleInstallOrUpdate(detailItem)}
                  >
                    {installingId === detailItem.id && <Spinner data-icon="inline-start" />}
                    {installed ? (hasUpdate ? "升级插件" : "已安装") : "安装此插件"}
                  </Button>
                </SheetFooter>
              </>
            )
          })()}
        </SheetContent>
      </Sheet>

      {/* 管理市场源弹窗 */}
      <Dialog open={manageOpen} onOpenChange={setManageOpen}>
        <DialogContent className="tonal-form bg-background sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>管理插件市场源</DialogTitle>
            <DialogDescription>
              添加或刷新社区及团队内部 Git 市场仓库，内置官方源不可删除。
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              {markets.length === 0 ? (
                <Empty className="tonal-surface border-0 rounded-lg px-3 py-4 text-center text-xs text-muted-foreground">
                  暂无已配置的插件市场源
                </Empty>
              ) : (
                markets.map((market) => {
                  const busy = marketActionId === market.id
                  return (
                    <div
                      key={market.id}
                      className="flex items-center justify-between gap-2 rounded-lg bg-muted/60 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-medium text-foreground">
                            {market.name || market.id}
                          </span>
                          {market.builtin && (
                            <TrustIcon tier="builtin" />
                          )}
                          {market.stale && (
                            <Badge variant="warning" className="h-4 px-1 text-[10px] font-normal">
                              缓存
                            </Badge>
                          )}
                        </div>
                        <div className="truncate font-mono text-[11px] text-muted-foreground">
                          {market.url}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost"
                          disabled={busy}
                          aria-label={`刷新 ${market.name || market.id}`}
                          onClick={() => void handleRefreshMarket(market.id)}
                        >
                          {busy ? <Spinner className="size-3.5" /> : <RefreshCwIcon className="size-3.5" />}
                        </Button>
                        {!market.builtin && (
                          <Button
                            type="button"
                            size="icon-xs"
                            variant="ghost"
                            disabled={busy}
                            aria-label={`删除 ${market.name || market.id}`}
                            onClick={() => void handleRemoveMarket(market.id)}
                            className="text-destructive hover:text-destructive"
                          >
                            <Trash2Icon className="size-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>
                  )
                })
              )}
            </div>

            <form onSubmit={(e) => void handleAddMarket(e)} className="flex flex-col gap-3 rounded-lg bg-muted/15 p-3">
              <div className="text-xs font-medium text-foreground">添加市场源</div>
              <FieldGroup className="gap-2.5">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="market-name">显示名称（可选）</FieldLabel>
                    <Input
                      id="market-name"
                      value={newMarketName}
                      disabled={addingMarket}
                      onChange={(e) => setNewMarketName(e.target.value)}
                      placeholder="例如：团队内部市场"
                      className="h-8 text-xs"
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="market-ref">分支（可选）</FieldLabel>
                    <Input
                      id="market-ref"
                      value={newMarketRef}
                      disabled={addingMarket}
                      onChange={(e) => setNewMarketRef(e.target.value)}
                      placeholder="main"
                      className="h-8 font-mono text-xs"
                    />
                  </Field>
                </div>
                <Field>
                  <FieldLabel htmlFor="market-url">仓库地址</FieldLabel>
                  <Input
                    id="market-url"
                    value={newMarketUrl}
                    disabled={addingMarket}
                    onChange={(e) => {
                      setNewMarketUrl(e.target.value)
                      if (marketError) setMarketError("")
                    }}
                    placeholder="https://github.com/your-org/rcodex-marketplace.git"
                    className="h-8 font-mono text-xs"
                    required
                  />
                  <FieldError>{marketError}</FieldError>
                </Field>
              </FieldGroup>

              <div className="flex justify-end">
                <Button type="submit" size="xs" disabled={addingMarket || !newMarketUrl.trim()}>
                  {addingMarket ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <PlusIcon data-icon="inline-start" />
                  )}
                  添加市场源
                </Button>
              </div>
            </form>
          </div>

          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => setManageOpen(false)}>
              完成
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
