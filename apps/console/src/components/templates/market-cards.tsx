import { useEffect, useState, type ReactNode } from "react"
import { CloudOffIcon } from "lucide-react"
import {
  marketApi,
  type Asset,
  type Detail,
  type Mine,
  type Page,
  type MarketRef,
} from "@/lib/market-api"
import { getTemplateCategoryLabel } from "@/lib/templates-api"
import { useI18n } from "@/lib/i18n"
import { Card } from "../ui/card"
import { Empty } from "../ui/empty"
import { Button } from "../ui/button"
import { MarketDetail, MarketStatus } from "./market-detail"
import { Spinner } from "../ui/spinner"
import { Skeleton } from "../ui/skeleton"
import { MetaText } from "../ui/tag-meta"
import { toast } from "../ui/toast"

export type MarketProps = {
  mine?: Mine
  own: boolean
  offline: boolean
  query: string
  refresh: () => void
  reset: () => void
  builtin: () => void
  publish: (id: string) => void
  local: (id: string) => void
  apply: (item: Detail, ref: MarketRef) => void
  skill: (name: string) => ReactNode
  loading: (v: boolean) => void
  changed: () => void
}
export function MarketCards(p: MarketProps) {
  const { t } = useI18n()
  const [page, setPage] = useState<Page>()
  const [next, more] = useState(1)
  const [failed, fail] = useState(false)
  const [selected, select] = useState<Asset>()
  const [removed, remove] = useState<string[]>([])
  const [pending, wait] = useState(false)
  const { own, query, loading } = p
  useEffect(() => {
    if (own) return
    const c = new AbortController()
    const q = new URLSearchParams(query)
    q.set("page", String(next))
    if (next > 1) q.delete("refresh")
    wait(true)
    loading(true)
    fail(false)
    void marketApi
      .list(q, c.signal)
      .then((result) => {
        if (c.signal.aborted) return
        setPage((prev) => ({
          ...result,
          items: [
            ...new Map(
              [...(prev?.items ?? []), ...result.items].map((x) => [x.id, x])
            ).values(),
          ],
        }))
      })
      .catch(() => {
        if (!c.signal.aborted) fail(true)
      })
      .finally(() => {
        if (!c.signal.aborted) {
          wait(false)
          loading(false)
        }
      })
    return () => {
      c.abort()
      loading(false)
    }
  }, [own, query, next, loading])
  const params = new URLSearchParams(query)
  const q = params.get("q")?.toLowerCase() ?? ""
  const rows = (
    own
      ? p.mine?.items.filter(
          (a) =>
            a.kind === params.get("kind") &&
            (!params.has("category") ||
              a.category === params.get("category")) &&
            [a.title, a.summary, ...a.tags].join(" ").toLowerCase().includes(q)
        )
      : page?.items
  )?.filter((a) => !removed.includes(a.id))
  function gone(id: string) {
    remove((prev) => [...prev, id])
    select((cur) => (cur?.id === id ? undefined : cur))
    toast.add({ type: "warning", title: t("该模板已下架或不存在") })
  }
  if (!rows && (own ? p.offline : failed))
    return (
      <Empty className="border-0">
        <CloudOffIcon />
        {t("社区市场暂不可用")}
        <MetaText>{t("当前未连接社区服务，本地模板不受影响")}</MetaText>
        <Button onClick={p.refresh}>{t("重新连接")}</Button>
        <Button variant="secondary" onClick={p.builtin}>
          {t("浏览官方内置")}
        </Button>
      </Empty>
    )
  if (!rows)
    return (
      <div className="grid gap-3 p-4">
        {[1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-28" />
        ))}
      </div>
    )
  return (
    <div className="flex min-h-0 flex-1 overflow-hidden text-sm">
      <div
        className={`min-w-0 flex-col gap-3 overflow-auto border-border/60 p-4 md:flex md:w-[44%] md:border-r lg:w-[48%] ${selected ? "hidden" : "flex w-full"}`}
      >
        {!rows.length && (
          <Empty className="border-0">
            {t("当前筛选下暂无模板")}
            <Button variant="secondary" onClick={p.reset}>
              {t("重置筛选")}
            </Button>
          </Empty>
        )}
        <div
          className="grid gap-3 xl:grid-cols-2"
          onKeyDown={(e) => {
            if (!["ArrowDown", "ArrowUp"].includes(e.key)) return
            e.preventDefault()
            const cards = Array.from(
              e.currentTarget.querySelectorAll<HTMLElement>('[role="button"]')
            )
            const card =
              cards[
                cards.indexOf(e.target as HTMLElement) +
                  (e.key === "ArrowDown" ? 1 : -1)
              ]
            card?.focus()
            if (window.matchMedia("(min-width: 768px)").matches) card?.click()
          }}
        >
          {rows.map((item) => (
            <Card
              variant="surface"
              key={item.id}
              role="button"
              tabIndex={0}
              aria-pressed={selected?.id === item.id}
              onClick={() => select(item)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault()
                  select(item)
                }
              }}
              className="min-w-0 cursor-pointer gap-2 rounded-xl p-4 wrap-anywhere hover:bg-accent focus-visible:ring-2 aria-pressed:bg-primary/5 aria-pressed:ring-1 aria-pressed:ring-primary/25"
            >
              <strong data-i18n-ignore>{item.title}</strong>
              {own && <MarketStatus item={item} />}
              {item.schemaVersion > 1 && (
                <span className="w-fit rounded bg-warning-soft px-1.5 py-0.5 text-[11px] text-warning-foreground">
                  {t("需升级网关")}
                </span>
              )}
              <span data-i18n-ignore className="line-clamp-2 text-xs">
                {item.summary}
              </span>
              <div className="mt-auto flex flex-wrap items-center justify-between gap-1 border-t border-border/50 pt-2">
                {own ? (
                  <MetaText>
                    {t(getTemplateCategoryLabel(item.category))} ·{" "}
                    {item.updatedAt.slice(0, 10)}
                  </MetaText>
                ) : (
                  <bdi
                    data-i18n-ignore
                    className="truncate text-[11px] text-muted-foreground"
                  >
                    by {item.authorName}
                  </bdi>
                )}
                <MetaText className="font-mono">
                  v{item.version} · {item.installCount} {t("次安装")}
                </MetaText>
              </div>
            </Card>
          ))}
        </div>
        {page?.hasMore && (
          <Button
            variant="secondary"
            size="sm"
            disabled={pending}
            onClick={() => (failed ? p.refresh() : more(next + 1))}
          >
            {pending && <Spinner />}
            {t(failed ? "重试" : pending ? "加载中…" : "加载更多")} (
            {rows.length} / {page.total})
          </Button>
        )}
      </div>
      {selected ? (
        <MarketDetail
          {...p}
          key={selected.id}
          item={selected}
          back={() => select(undefined)}
          gone={gone}
        />
      ) : (
        <Empty className="hidden border-0 md:flex">
          {t("选择模板查看详情")}
        </Empty>
      )}
    </div>
  )
}
