import * as React from "react"
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { BotAvatar } from "@/components/bot-avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { copyTextToClipboard } from "@/lib/clipboard-files"
import { useI18n } from "@/lib/i18n"
import { toast } from "@/components/ui/toast"
import { Spinner } from "@/components/ui/spinner"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import type { TaskBotAvatar } from "@/lib/gateway-api"
import { cn } from "@/lib/utils"

export type ChatApprovalDecision = "approved" | "always" | "rejected"

export interface ChatApprovalItem {
  id: string
  actorName: string
  actorAvatar?: TaskBotAvatar
  actorSeed?: string
  reason?: string
  summary: string
  command?: string
  approveLabel?: string
  allowAlways?: boolean
  canResolve?: boolean
  onResolve: (decision: ChatApprovalDecision) => Promise<void>
}

function ApprovalPreview({
  text,
  command,
}: {
  text: string
  command: boolean
}) {
  const { t } = useI18n()
  const id = React.useId()
  const pre = React.useRef<HTMLPreElement>(null)
  const [expanded, setExpanded] = React.useState(false)
  const [overflow, setOverflow] = React.useState(false)
  const [feedback, setFeedback] = React.useState("")
  const lines = React.useMemo(() => text.split(/\r\n?|\n/).length, [text])
  const canExpand = lines > 4 || overflow

  // 窄屏下单行命令也可能折成五行以上，按实际排版补充判断并合并至单帧 rAF。
  React.useLayoutEffect(() => {
    const node = pre.current
    if (!node || expanded || lines > 4) return
    let rafId: number | null = null
    const measure = () => {
      const next = node.scrollHeight > node.clientHeight
      setOverflow((prev) => (prev === next ? prev : next))
    }
    const scheduleMeasure = () => {
      if (rafId !== null) return
      rafId = window.requestAnimationFrame(() => {
        rafId = null
        measure()
      })
    }
    scheduleMeasure()
    if (typeof ResizeObserver !== "function") {
      return () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId)
      }
    }
    const observer = new ResizeObserver(scheduleMeasure)
    observer.observe(node)
    return () => {
      observer.disconnect()
      if (rafId !== null) window.cancelAnimationFrame(rafId)
    }
  }, [expanded, lines, text])

  React.useEffect(() => {
    if (!feedback) return
    const timer = window.setTimeout(() => setFeedback(""), 1800)
    return () => window.clearTimeout(timer)
  }, [feedback])

  async function copy() {
    try {
      await copyTextToClipboard(text)
      setFeedback("已复制")
    } catch {
      setFeedback("复制失败")
    }
  }

  return (
    <div className="rounded-xl bg-muted text-xs">
      <div className="flex flex-wrap items-center justify-between gap-1 border-b border-border/60 px-2 py-1 text-muted-foreground">
        <span className="pl-1 font-medium">
          {command ? t("命令") : t("操作摘要")}
          {lines > 1 && <> · {t(`${lines} 行`)}</>}
        </span>
        <div className="ml-auto flex items-center gap-1">
          {canExpand && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              aria-expanded={expanded}
              aria-controls={id}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? "收起" : "展开全部"}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => void copy()}
          >
            <span aria-live="polite">{feedback || "复制"}</span>
          </Button>
        </div>
      </div>
      <div className="relative px-3 py-2">
        <pre
          ref={pre}
          id={id}
          data-i18n-ignore="true"
          tabIndex={expanded ? 0 : undefined}
          className={cn(
            "m-0 font-mono text-xs leading-5 [overflow-wrap:anywhere] whitespace-pre-wrap",
            expanded ? "max-h-60 overflow-auto" : "max-h-[4lh] overflow-clip"
          )}
        >
          {text}
        </pre>
        {canExpand && !expanded && (
          <div className="flex justify-center bg-linear-to-b from-transparent to-muted pt-1 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-6 before:h-5 before:bg-linear-to-b before:from-transparent before:to-muted/80">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="text-muted-foreground"
              aria-controls={id}
              aria-expanded={false}
              onClick={() => setExpanded(true)}
            >
              {lines > 4 ? t(`展开全部 ${lines} 行`) : "展开全部"}
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}

export function ChatApprovalBar({
  items,
  className,
}: {
  items: ChatApprovalItem[]
  className?: string
}) {
  const { t } = useI18n()
  const [focus, setFocus] = React.useState({ id: items[0]?.id, index: 0 })
  // 同一帧内就要拦截重复提交，切卡后仍保留各自的在途决策。
  const locks = React.useRef(new Map<string, ChatApprovalDecision>())
  const [pending, setPending] = React.useState(
    () => new Map<string, ChatApprovalDecision>()
  )
  const found = items.findIndex((item) => item.id === focus.id)
  const index =
    found >= 0 ? found : Math.max(0, Math.min(focus.index, items.length - 1))
  const item = items[index]
  // 队列刷新优先跟随原审批，移除后接续相同位置，末项则回退。
  if (item?.id !== focus.id || index !== focus.index)
    setFocus({ id: item?.id, index })
  if (!item) return null

  const busy = pending.get(item.id)
  const command = item.command?.trim() ? item.command : ""
  const summary = item.summary.trim()
  const text = command || (summary ? item.summary : t("待审批操作"))

  async function resolve(decision: ChatApprovalDecision) {
    if (item.canResolve === false || locks.current.has(item.id)) return
    locks.current.set(item.id, decision)
    setPending(new Map(locks.current))
    try {
      await item.onResolve(decision)
    } catch {
      toast.add({ title: "审批提交失败", type: "error" })
    } finally {
      locks.current.delete(item.id)
      setPending(new Map(locks.current))
    }
  }

  return (
    <section
      className={cn(
        "relative min-w-0 rounded-2xl border border-border bg-card text-card-foreground shadow-xs",
        className
      )}
    >
      <div className="absolute inset-x-3 top-0 h-0.5 bg-linear-to-r from-warning via-warning/50 to-transparent" />
      <div key={item.id} className="flex flex-col gap-2 px-3.5 py-3">
        <div className="flex items-center gap-2">
          <BotAvatar
            avatar={item.actorAvatar}
            seed={item.actorSeed || item.actorName}
            size="xs"
            preferStatic
            className="size-6 shrink-0 rounded-md"
          />
          <span
            data-i18n-ignore="true"
            title={item.actorName}
            className="max-w-[35%] truncate text-sm font-semibold"
          >
            {item.actorName}
          </span>
          <span className="text-muted-foreground">·</span>
          <span
            className="min-w-0 flex-1 truncate text-xs text-muted-foreground"
            title={item.reason}
          >
            {item.reason || "请求执行操作"}
          </span>
          <Badge
            variant="warning"
            className="shrink-0 gap-1.5 rounded-full text-[11px]"
          >
            <span className="size-1.5 rounded-full bg-warning" />
            待审批
          </Badge>
        </div>
        {command && summary && summary !== command.trim() && (
          <p title={summary} className="truncate text-xs">
            {summary}
          </p>
        )}
        <ApprovalPreview key={text} text={text} command={Boolean(command)} />
      </div>
      <div className="flex flex-wrap items-center gap-2 rounded-b-2xl border-t border-border/60 bg-muted/30 px-3 py-2">
        {items.length > 1 && (
          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t("上一条审批")}
              disabled={!index}
              onClick={() =>
                setFocus({ id: items[index - 1].id, index: index - 1 })
              }
            >
              <ChevronLeftIcon />
            </Button>
            <span aria-live="polite" className="tabular-nums">
              {index + 1} / {items.length}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t("下一条审批")}
              disabled={index === items.length - 1}
              onClick={() =>
                setFocus({ id: items[index + 1].id, index: index + 1 })
              }
            >
              <ChevronRightIcon />
            </Button>
          </div>
        )}
        {item.canResolve === false ? (
          <span role="status" className="ml-auto text-xs text-muted-foreground">
            正在同步审批详情…
          </span>
        ) : (
          <div
            key={"actions-" + item.id}
            className="ml-auto flex flex-wrap justify-end gap-1.5"
            aria-busy={Boolean(busy)}
          >
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={Boolean(busy)}
              className="hover:border-destructive/40 hover:text-destructive"
              onClick={() => void resolve("rejected")}
            >
              {busy === "rejected" && <Spinner data-icon="inline-start" />}拒绝
            </Button>
            {item.allowAlways && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={Boolean(busy)}
                      onClick={() => void resolve("always")}
                    />
                  }
                >
                  {busy === "always" && <Spinner data-icon="inline-start" />}
                  本会话始终允许
                </TooltipTrigger>
                <TooltipContent side="top">
                  仅当前成员本会话内自动放行，开启新话题后失效
                </TooltipContent>
              </Tooltip>
            )}
            <Button
              type="button"
              size="sm"
              disabled={Boolean(busy)}
              onClick={() => void resolve("approved")}
            >
              {busy === "approved" && <Spinner data-icon="inline-start" />}
              {item.approveLabel || (item.allowAlways ? "允许本次" : "允许")}
            </Button>
          </div>
        )}
      </div>
    </section>
  )
}
