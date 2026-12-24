import { useEffect, useState, useRef, type ReactNode } from "react"
import { ArrowLeftIcon, BookOpenTextIcon } from "lucide-react"
import {
  marketApi,
  marketError,
  type Asset,
  type Detail,
} from "@/lib/market-api"
import {
  getTemplateCategoryLabel,
  notifyTemplatesChanged,
} from "@/lib/templates-api"
import { useI18n } from "@/lib/i18n"
import type { MarketProps as Props } from "./market-cards"

import { Button } from "../ui/button"
import { Alert } from "../ui/alert"
import { ConfirmAlertDialog } from "../ui/alert-dialog"
import { Skeleton } from "../ui/skeleton"
import { StatusDot, MetaText } from "../ui/tag-meta"
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "../ui/accordion"
import { toast } from "../ui/toast"

export function MarketStatus({ item }: { item?: Asset }) {
  const { t } = useI18n()
  if (!item) return null
  const states = {
    approved: ["success", "已上架"],
    pending: ["warning", "审核中"],
    rejected: ["error", "已驳回"],
    unlisted: ["muted", "已下架"],
  } as const
  const [tone, label] = states[item.reviewStatus]
  return (
    <StatusDot tone={tone}>
      {t(label)} v{item.version}
    </StatusDot>
  )
}
function Content({
  payload,
  skill,
}: {
  payload: Detail["payload"]
  skill: (name: string) => ReactNode
}) {
  const { t } = useI18n()
  const members = "members" in payload ? payload.members : [payload]
  return (
    <>
      {"members" in payload && payload.orchestration?.guidelines && (
        <Accordion>
          <AccordionItem value="rules">
            <AccordionTrigger>{t("群协作规约")}</AccordionTrigger>
            <AccordionContent className="whitespace-pre-wrap" data-i18n-ignore>
              {payload.orchestration.guidelines}
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      )}
      {members.map((m, i) => (
        <div className="flex flex-col gap-2 rounded-xl bg-muted/40 p-3" key={i}>
          <strong data-i18n-ignore>{m.name}</strong>
          {"focus" in m && <span data-i18n-ignore>{m.focus}</span>}
          <div className="flex flex-wrap gap-2">
            {m.recommendedSkills?.map(skill)}
          </div>
          <Accordion>
            {[
              ...[
                { path: t("身份设定"), content: m.identity },
                { path: t("行为原则"), content: m.soul },
              ],
              ...(m.knowledgeFiles ?? []),
            ].map(
              (doc, j) =>
                doc.content && (
                  <AccordionItem value={String(j)} key={j}>
                    <AccordionTrigger>
                      <BookOpenTextIcon className="size-4 shrink-0" />
                      <bdi data-i18n-ignore>{doc.path}</bdi>
                      <MetaText>
                        {new TextEncoder().encode(doc.content).length} B
                      </MetaText>
                    </AccordionTrigger>
                    <AccordionContent>
                      <pre
                        data-i18n-ignore
                        className="max-h-64 overflow-auto rounded-lg bg-muted/60 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap"
                      >
                        {doc.content}
                      </pre>
                    </AccordionContent>
                  </AccordionItem>
                )
            )}
          </Accordion>
        </div>
      ))}
    </>
  )
}
export function MarketDetail({
  item,
  back,
  gone,
  ...p
}: Props & { item: Asset; back: () => void; gone: (id: string) => void }) {
  const { t } = useI18n()
  const [data, set] = useState<Detail>()
  const [error, fail] = useState("")
  const [busy, wait] = useState(false)
  const [confirm, ask] = useState(false)
  const [retry, again] = useState(0)
  const onGone = useRef(gone)
  useEffect(() => {
    onGone.current = gone
  }, [gone])
  useEffect(() => {
    if (item.schemaVersion > 1) return
    const c = new AbortController()
    fail("")
    void marketApi
      .detail(item.id, c.signal)
      .then((r) => {
        if (!c.signal.aborted) set(r.asset)
      })
      .catch((e) => {
        if (c.signal.aborted) return
        if (e.status === 404) onGone.current(item.id)
        else fail(marketError(e))
      })
    return () => c.abort()
  }, [item, retry])
  const a = data ?? item
  async function run() {
    if (busy) return
    wait(true)
    try {
      if (p.own) {
        await marketApi.withdraw(a.id)
        p.changed()
        toast.add({ title: t("已下架"), type: "success" })
      } else if (data) {
        await marketApi.save(data)
        notifyTemplatesChanged()
        set({ ...data, alreadyImported: true })
        toast.add({
          title: t("已保存到本地模板"),
          type: "success",
          actionProps: {
            children: t("前往查看"),
            onClick: () => p.local(data.localId),
          },
        })
      }
    } catch (e) {
      if ((e as { status: number }).status === 404) gone(a.id)
      else toast.add({ type: "error", title: t(marketError(e)) })
    } finally {
      wait(false)
      ask(false)
    }
  }
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-5 wrap-anywhere">
        <Button className="self-start md:hidden" variant="ghost" onClick={back}>
          <ArrowLeftIcon />
          {t("返回列表")}
        </Button>
        <h2 className="text-lg font-semibold" data-i18n-ignore>
          {a.title}
        </h2>
        {p.own && <MarketStatus item={a} />}
        <MetaText className="flex-wrap">
          <bdi data-i18n-ignore>by {a.authorName}</bdi> · v{a.version} ·{" "}
          {a.installCount} {t("次安装")} · {a.updatedAt.slice(0, 10)} ·{" "}
          {t(getTemplateCategoryLabel(a.category))}
        </MetaText>
        <span data-i18n-ignore>{a.summary}</span>
        {a.schemaVersion > 1 ? (
          <Alert variant="warning">{t(marketError({ status: 422 }))}</Alert>
        ) : error ? (
          <Alert variant="destructive">
            {t(error)}
            <Button variant="ghost" onClick={() => again(retry + 1)}>
              {t("重试")}
            </Button>
          </Alert>
        ) : a.reviewStatus === "rejected" ? (
          <Alert variant="destructive">
            {t("审核未通过")}
            <span data-i18n-ignore>{a.reviewReason}</span>
          </Alert>
        ) : a.reviewStatus === "pending" ? (
          <Alert variant="info">
            {t("正在等待人工审核，通过后将在社区市场公开展示")}
          </Alert>
        ) : null}
        {data ? (
          <Content payload={data.payload} skill={p.skill} />
        ) : (
          !error && a.schemaVersion === 1 && <Skeleton className="h-40" />
        )}
      </div>
      <div className="flex flex-wrap justify-between gap-2 border-t border-border/60 bg-card p-3">
        {p.own ? (
          <>
            {a.reviewStatus !== "unlisted" && (
              <Button variant="ghost" disabled={busy} onClick={() => ask(true)}>
                {t("撤回下架")}
              </Button>
            )}
            <Button
              disabled={!a.sourceLocalId || busy || !data}
              onClick={() => p.publish(a.sourceLocalId!)}
            >
              {t(
                a.reviewStatus === "rejected"
                  ? "修改后重新提交审核"
                  : a.reviewStatus === "unlisted"
                    ? "重新上架"
                    : "发布新版本"
              )}
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="secondary"
              disabled={!data || busy}
              onClick={() =>
                data?.alreadyImported ? p.local(data.localId) : void run()
              }
            >
              {t(data?.alreadyImported ? "前往查看" : "保存到本地模板")}
            </Button>
            <Button
              disabled={!data || busy}
              onClick={() =>
                data &&
                p.apply(data, {
                  id: a.id,
                  version: a.version,
                  onGone: () => gone(a.id),
                })
              }
            >
              {t(a.kind === "org_blueprint" ? "一键组建" : "一键聘用")}
            </Button>
          </>
        )}
      </div>
      <ConfirmAlertDialog
        open={confirm}
        onOpenChange={ask}
        title={t("撤回下架") + " · " + a.title}
        description={t(
          "下架后将从社区市场移除，其他用户已聘用到本机的智能体不受影响。"
        )}
        confirmLabel={t("确认下架")}
        pending={busy}
        onConfirm={run}
      />
    </div>
  )
}
