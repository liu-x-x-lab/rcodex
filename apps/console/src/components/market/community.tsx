import {
  createContext,
  useContext,
  useState,
  useEffect,
  type ReactNode,
} from "react"
import { GlobeIcon } from "lucide-react"
import type { PluginView } from "@/lib/plugins-api"
import { Button } from "../ui/button"
import { MetaText } from "../ui/tag-meta"
import { TrustIcon } from "../plugins/plugin-meta"
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip"
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group"
import {
  Select,
  SelectContent,
  SelectTrigger,
  SelectValue,
  SelectItem,
} from "../ui/select"
import { Skeleton } from "../ui/skeleton"
import { Alert } from "../ui/alert"
import { Card } from "../ui/card"
import { Input } from "../ui/input"
import { call, type Detail, type Kind, type Mine, type Item } from "./bundle"
import { PermissionsBlock, useCopy, failure } from "./report"
import { MarketBundlePublishDialog } from "./market-bundle-publish-dialog"
import { BundleDetail } from "./detail"

const Context = createContext<{
  kind: Kind
  enabled: boolean
  mine?: Mine
  error?: unknown
  reload: () => void
  share: (id: string) => void
} | null>(null)
export function BundleProvider({
  kind,
  active,
  children,
}: {
  kind: Kind
  active: boolean
  children: ReactNode
}) {
  const [state, setState] = useState<{
      enabled: boolean
      mine?: Mine
      error?: unknown
    }>({ enabled: false }),
    [rev, setRev] = useState(0),
    [id, setId] = useState("")
  function reload() {
    setRev((n) => n + 1)
  }
  // 同一视图内所有卡片共享连接状态和发布记录，避免逐卡请求。
  useEffect(() => {
    if (!active) return
    const c = new AbortController()
    async function load() {
      const { enabled } = await call<{ enabled: boolean }>(
        kind,
        "status",
        undefined,
        c.signal
      )
      const mine = enabled
        ? await call<Mine>(kind, "mine", undefined, c.signal)
        : undefined
      if (!c.signal.aborted) setState({ enabled, mine })
    }
    load().catch((error) => {
      if (!c.signal.aborted) setState({ enabled: false, error })
    })
    return () => c.abort()
  }, [active, kind, rev])
  return (
    <Context.Provider value={{ ...state, kind, reload, share: setId }}>
      {children}
      {id && (
        <MarketBundlePublishDialog
          key={id}
          localId={id}
          kind={kind}
          mine={state.mine}
          close={(done) => {
            setId("")
            if (done) reload()
          }}
        />
      )}
    </Context.Provider>
  )
}
export function ShareButton({ localId }: { localId: string }) {
  const ctx = useContext(Context),
    t = useCopy()
  if (!ctx) return null
  const button = (
    <Button
      variant="ghost"
      size="xs"
      disabled={!ctx.enabled}
      onClick={() => ctx.share(localId)}
    >
      {ctx.mine?.items.some((v) => v.sourceLocalId === localId)
        ? t("发布新版本")
        : t("推送到社区")}
    </Button>
  )
  return ctx.enabled ? (
    button
  ) : (
    <Tooltip>
      <TooltipTrigger render={<span tabIndex={0} />}>{button}</TooltipTrigger>
      <TooltipContent>{t("未连接社区服务，暂无法推送")}</TooltipContent>
    </Tooltip>
  )
}
type Props = {
  children: ReactNode
  installed?: PluginView[]
  done: (id?: string) => void
}
export function Community({ children, ...props }: Props) {
  const ctx = useContext(Context),
    t = useCopy(),
    [tab, setTab] = useState("sources")
  if (!ctx) return children
  return (
    <div className="space-y-3">
      <ToggleGroup
        className="flex-wrap rounded-lg bg-muted p-1"
        size="sm"
        value={[tab]}
        onValueChange={(v) => {
          if (v[0]) setTab(v[0])
        }}
      >
        <ToggleGroupItem value="sources">{t("市场源")}</ToggleGroupItem>
        <ToggleGroupItem value="community">{t("社区")}</ToggleGroupItem>
        <ToggleGroupItem value="mine">{t("我的发布")}</ToggleGroupItem>
      </ToggleGroup>
      {tab === "sources" ? (
        children
      ) : tab === "mine" && !ctx.mine ? (
        <Alert variant="info">
          {ctx.error ? failure(ctx.error, t) : t("尚未连接社区服务")}
          <Button variant="ghost" size="xs" onClick={ctx.reload}>
            {t("重试")}
          </Button>
        </Alert>
      ) : (
        <Gallery key={tab} mine={tab === "mine"} {...props} />
      )}
    </div>
  )
}
function Gallery({
  mine,
  installed,
  done,
}: Omit<Props, "children"> & { mine: boolean }) {
  const ctx = useContext(Context)!,
    { kind } = ctx,
    t = useCopy()
  const [sort, setSort] = useState("popular"),
    [page, setPage] = useState(1),
    [query, setQuery] = useState(""),
    [selected, select] = useState<Item>(),
    [rev, setRev] = useState(0),
    [busy, setBusy] = useState(false),
    [withdraw, setWithdraw] = useState("")
  const [result, setResult] = useState<{ items: Item[]; hasMore: boolean }>(),
    [error, setError] = useState<unknown>()
  const options = {
    popular: t("热门安装"),
    latest: t("最新发布"),
  }
  useEffect(() => {
    if (mine) return
    const c = new AbortController()
    const timer = setTimeout(
      () => {
        const q = new URLSearchParams({
          sort,
          q: query.trim(),
          page: String(page),
          limit: "18",
          refresh: rev ? "1" : "0",
        })
        call<{ items: Item[]; hasMore: boolean }>(
          kind,
          "assets?" + q,
          undefined,
          c.signal
        ).then(
          (r) => {
            if (!c.signal.aborted) setResult(r)
          },
          (e) => {
            if (!c.signal.aborted) setError(e)
          }
        )
      },
      query ? 250 : 0
    )
    return () => {
      clearTimeout(timer)
      c.abort()
    }
  }, [kind, mine, page, sort, query, rev])
  function reset(n = 1) {
    setError(undefined)
    setResult(undefined)
    setPage(n)
  }
  async function remove(id: string) {
    setBusy(true)
    setError(undefined)
    try {
      await call(kind, "assets/" + encodeURIComponent(id) + "/unpublish", {})
      setWithdraw("")
      ctx.reload()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }
  const items = mine ? ctx.mine?.items : result?.items
  const status = {
    approved: t("已上架"),
    pending: t("待审核"),
    rejected: t("已驳回"),
    unlisted: t("已下架"),
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {!mine && (
          <>
            <Input
              className="min-w-28 flex-1"
              value={query}
              maxLength={100}
              aria-label={t("搜索社区")}
              placeholder={t("搜索社区")}
              onChange={(e) => {
                reset()
                setQuery(e.target.value)
              }}
            />
            <Select
              value={sort}
              items={options}
              onValueChange={(s) => {
                if (s && s !== sort) {
                  reset()
                  setSort(s)
                }
              }}
            >
              <SelectTrigger aria-label={t("排序")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(options).map(([v, label]) => (
                  <SelectItem key={v} value={v}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        )}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            reset()
            if (mine) ctx.reload()
            else setRev((n) => n + 1)
          }}
        >
          {t("刷新")}
        </Button>
      </div>
      {!!error && <Alert variant="destructive">{failure(error, t)}</Alert>}
      {!items && !error && <Skeleton className="h-36" />}
      {items?.length === 0 && <MetaText>{t("暂无内容")}</MetaText>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {items?.map((a) => (
          <Card
            key={a.id}
            variant="surface"
            className="flex min-w-0 flex-col gap-2 rounded-xl p-4 [overflow-wrap:anywhere]"
          >
            <div className="flex items-center justify-between gap-2">
              <strong data-i18n-ignore>{a.title}</strong>
              {mine && <MetaText>{status[a.reviewStatus]}</MetaText>}
            </div>
            <MetaText>
              {kind === "skill" ? (
                <GlobeIcon />
              ) : (
                <TrustIcon tier="community" />
              )}
              {t("社区")} · <bdi data-i18n-ignore>by {a.authorName}</bdi>
            </MetaText>
            <p
              data-i18n-ignore
              className="line-clamp-2 flex-1 text-xs leading-5 text-muted-foreground"
            >
              {a.summary}
            </p>
            {kind === "plugin" && (
              <PermissionPreview key={a.version} item={a} />
            )}
            {a.preview.riskCount > 0 && (
              <span className="self-start rounded bg-warning-soft px-1.5 py-0.5 text-[11px] font-medium text-warning-foreground">
                {a.preview.riskCount} {t("项风险提示")}
              </span>
            )}
            {mine && a.reviewReason && (
              <Alert variant="destructive">{a.reviewReason}</Alert>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <MetaText className="mr-auto">
                v{a.version} · {a.installCount} {t("安装")}
              </MetaText>
              {mine && a.sourceLocalId && (
                <ShareButton localId={a.sourceLocalId} />
              )}
              {mine && ["pending", "approved"].includes(a.reviewStatus) && (
                <Button
                  disabled={busy}
                  variant="ghost"
                  size="xs"
                  onClick={() =>
                    withdraw === a.id ? void remove(a.id) : setWithdraw(a.id)
                  }
                >
                  {withdraw === a.id ? t("确认下架") : t("下架")}
                </Button>
              )}
              {withdraw === a.id && (
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={busy}
                  onClick={() => setWithdraw("")}
                >
                  {t("取消")}
                </Button>
              )}
              <Button variant="secondary" size="xs" onClick={() => select(a)}>
                {t("查看详情")}
              </Button>
            </div>
          </Card>
        ))}
      </div>
      {!mine && (
        <div className="flex gap-2">
          {page > 1 && (
            <Button variant="ghost" onClick={() => reset(page - 1)}>
              {t("上一页")}
            </Button>
          )}
          {result?.hasMore && (
            <Button variant="ghost" onClick={() => reset(page + 1)}>
              {t("下一页")}
            </Button>
          )}
        </div>
      )}
      {selected && (
        <BundleDetail
          key={selected.id}
          item={selected}
          installed={installed}
          close={() => select(undefined)}
          done={(id) => {
            setRev((n) => n + 1)
            done(id)
          }}
        />
      )}
    </div>
  )
}

// 列表缺少权限摘要，仅在用户展开时取该版本详情，安装时仍重新获取。
function PermissionPreview({ item }: { item: Item }) {
  const t = useCopy()
  const [open, setOpen] = useState(false),
    [detail, setDetail] = useState<Detail>(),
    [error, setError] = useState<unknown>()
  useEffect(() => {
    if (!open || detail) return
    const c = new AbortController()
    call<{ asset: Detail }>(
      "plugin",
      "assets/" + encodeURIComponent(item.id),
      undefined,
      c.signal
    ).then(
      ({ asset }) => {
        if (c.signal.aborted) return
        if (
          asset.id === item.id &&
          asset.version === item.version &&
          asset.permissions
        )
          setDetail(asset)
        else setError({ status: 409 })
      },
      (e) => {
        if (!c.signal.aborted) setError(e)
      }
    )
    return () => c.abort()
  }, [item.id, item.version, open, detail])
  return (
    <div>
      <Button
        variant="ghost"
        size="xs"
        aria-expanded={open}
        onClick={() => {
          setError(undefined)
          setOpen(!open)
        }}
      >
        {t("执行等级与权限")}
      </Button>
      {open &&
        (error ? (
          <Alert variant="warning">{failure(error, t)}</Alert>
        ) : detail?.permissions ? (
          <PermissionsBlock p={detail.permissions} />
        ) : (
          <Skeleton className="h-12" />
        ))}
    </div>
  )
}
