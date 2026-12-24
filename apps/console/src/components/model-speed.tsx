import * as React from "react"
import { GaugeIcon, RotateCwIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Spinner } from "@/components/ui/spinner"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import {
  bundled,
  metric,
  seconds,
  reason,
  type SpeedResult,
} from "@/lib/model-speed"
import type { ModelSpeed } from "@/hooks/use-model-speed"

const stopClass =
  "bg-destructive-soft text-destructive-foreground hover:bg-destructive-soft/80"
function Hint({ text, children }: { text: string; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<span tabIndex={0} />}>{children}</TooltipTrigger>
      <TooltipContent>{text}</TooltipContent>
    </Tooltip>
  )
}
function Timer() {
  const [elapsed, setElapsed] = React.useState(0)
  React.useEffect(() => {
    const start = performance.now()
    const timer = window.setInterval(
      () => setElapsed((performance.now() - start) / 1000),
      100
    )
    return () => window.clearInterval(timer)
  }, [])
  return (
    <span className="inline-flex min-w-24 items-center gap-1 text-info-foreground tabular-nums">
      <Spinner className="size-3" />
      测速中 <span aria-live="off">{elapsed.toFixed(1)}s</span>
    </span>
  )
}
function tone(r: SpeedResult) {
  if (bundled(r)) return "text-muted-foreground"
  const cli = r.mode === "cli_e2e"
  const n = metric(r, cli ? "total" : "ttft")
  return !n
    ? "text-muted-foreground"
    : n < (cli ? 5000 : 1500)
      ? "text-success-foreground"
      : n <= (cli ? 12000 : 4000)
        ? "text-warning-foreground"
        : "text-destructive-foreground"
}
export function SpeedNumbers({
  r,
  compact = false,
}: {
  r: SpeedResult
  compact?: boolean
}) {
  const { t } = useI18n()
  const cli = r.mode === "cli_e2e"
  const rate = metric(r, "tps")
  const total = (
    <strong className={tone(r)}>
      {t("总耗时")} {seconds(r.totalMs)}
    </strong>
  )
  const first = (
    <span className={cli ? "" : tone(r)}>
      {t("首字")} {seconds(metric(r, "ttft"))}
    </span>
  )
  const throughput = rate ? (
    <span>
      {r.usageEstimated ? "~" : ""}
      {rate.toFixed(1)} t/s
    </span>
  ) : (
    <span>{t("速率")} —</span>
  )
  if (bundled(r))
    return (
      <>
        <Hint text={t("整包一次性返回，无分段首字与流式速率")}>
          <Badge variant="secondary">整包</Badge>
        </Hint>{" "}
        {!compact && (
          <>
            {first} · {throughput} ·{" "}
          </>
        )}
        {total}
      </>
    )
  return (
    <>
      {cli && (
        <>
          <Hint
            text={
              r.startupMs != null
                ? t("本机启动") + " " + (r.startupMs / 1000).toFixed(2) + "s"
                : t("耗时含本机运行时启动")
            }
          >
            <Badge variant="warning">含启动</Badge>
          </Hint>{" "}
          {total} ·{" "}
        </>
      )}
      {(!cli || metric(r, "ttft")) && <>{first} · </>}
      {rate && r.usageEstimated ? (
        <Hint text={t("基于输出字数保守估算")}>{throughput}</Hint>
      ) : (
        throughput
      )}
      {!compact && !cli && (
        <span className="text-muted-foreground">
          {" "}
          · {t("总耗时")} {seconds(r.totalMs)}
        </span>
      )}
    </>
  )
}
type RowProps = { speed: ModelSpeed; model: string }
export function SpeedValue({
  speed: s,
  model,
  ratio,
  compact = false,
}: { ratio?: number; compact?: boolean } & RowProps) {
  const { t, isEnglish } = useI18n()
  const data = s.samples.get(model)
  const index = s.pending.indexOf(model)
  if (index >= 0)
    return (
      <span role="status" className="text-xs">
        {index === 0 ? (
          <Timer key={model} />
        ) : (
          <Badge variant="secondary">排队中</Badge>
        )}
      </span>
    )
  if (!data) return null
  const r = data.result
  const stale = data.revision !== s.revision
  const age = Math.max(0, Math.floor((s.now - Date.parse(r.testedAt)) / 60000))
  const error = reason(r.errorCode || r.status)
  if (compact) {
    const rate = metric(r, "tps")
    const whole = bundled(r) || (r.mode === "cli_e2e" && !metric(r, "ttft"))
    const time = seconds(whole ? r.totalMs : metric(r, "ttft"))
    const value =
      r.status !== "ok"
        ? t(error)
        : whole
          ? t(bundled(r) ? "整包" : "总耗时") + " · " + time
          : time +
            " · " +
            (rate
              ? (r.usageEstimated ? "~" : "") + Number(rate.toFixed(1)) + "t/s"
              : "—")
    const note = [
      stale && t("配置已变"),
      data.dirty && t("基于未保存草稿"),
      s.now - Date.parse(r.testedAt) > 3600000
        ? t("已过期")
        : age
          ? age + (isEnglish ? "m ago" : " 分钟前")
          : t("刚刚"),
      r.status === "ok" ? t("总耗时") + " " + seconds(r.totalMs) : t(error),
    ]
      .filter(Boolean)
      .join(" · ")
    const connection = [
      "not_logged_in",
      "invalid_account",
      "runtime_not_installed",
    ].includes(r.errorCode || "")
    return (
      <>
        <span
          className={cn(
            "max-w-[45%] shrink-0 truncate font-mono text-[11.5px] tabular-nums",
            stale ? "text-muted-foreground" : tone(r)
          )}
        >
          {connection ? (
            <button
              type="button"
              title={note}
              className="speed-recovery text-warning-foreground underline"
              onClick={s.openConnection}
            >
              {t("连接配置")}
            </button>
          ) : (
            <span title={note} aria-label={value + " · " + note}>
              {stale ? t("配置已变") : value}
            </span>
          )}
        </span>
        {ratio != null && !stale && (
          <span className="absolute inset-x-2.5 bottom-0 h-0.5 overflow-hidden rounded-full bg-muted">
            <span
              className={cn(
                "block h-full origin-left bg-current motion-safe:transition-transform",
                tone(r)
              )}
              style={{ transform: "scaleX(" + ratio + ")" }}
            />
          </span>
        )}
      </>
    )
  }
  return (
    <div
      aria-live="polite"
      className="order-last min-w-0 basis-full text-xs sm:order-none sm:basis-auto"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <div
          className={cn(
            "font-mono tabular-nums",
            stale ? "opacity-55" : age > 15 && "saturate-50"
          )}
        >
          {r.status === "ok" ? (
            <SpeedNumbers r={r} />
          ) : r.status === "unsupported" ? (
            <span className="text-muted-foreground">暂不支持测速</span>
          ) : [
              "not_logged_in",
              "invalid_account",
              "runtime_not_installed",
            ].includes(r.errorCode || "") ? (
            <button
              type="button"
              className="text-warning-foreground underline"
              onClick={s.openConnection}
            >
              {t(error)} · {t("连接配置")}
            </button>
          ) : (
            <Hint text={t(error)}>
              <span className="text-destructive-foreground">{t(error)}</span>
            </Hint>
          )}
        </div>
        {stale ? (
          <Badge variant="warning">配置已变</Badge>
        ) : (
          <>
            {data.dirty && <Badge variant="warning">基于未保存草稿</Badge>}
            {r.status === "ok" && (
              <span className="text-[11px] text-muted-foreground">
                {age >= 60 && s.now - Date.parse(r.testedAt) > 3600000
                  ? t("已过期")
                  : age === 0
                    ? t("刚刚")
                    : isEnglish
                      ? age + "m ago"
                      : age + " 分钟前"}
              </span>
            )}
          </>
        )}
      </div>
      {ratio != null && !stale && (
        <div className="mt-1 h-[2px] overflow-hidden rounded-full bg-muted">
          <div
            className={cn(
              "h-full origin-left bg-current motion-safe:transition-transform",
              tone(r)
            )}
            style={{ transform: "scaleX(" + ratio + ")" }}
          />
        </div>
      )}
    </div>
  )
}
export function SpeedAction({
  speed: s,
  model,
  dedicated,
  disabled,
}: RowProps & { dedicated?: boolean; disabled?: boolean }) {
  const { t } = useI18n()
  const index = s.pending.indexOf(model)
  const result = s.samples.get(model)?.result
  if (index >= 0)
    return s.running ? null : (
      <Button
        type="button"
        size="xs"
        variant="ghost"
        className={index === 0 ? stopClass : ""}
        onClick={() => s.cancel(model)}
      >
        {index === 0 ? "停止" : "取消"}
      </Button>
    )
  if (result?.status === "unsupported" || s.blocked === "暂不支持测速")
    return result ? null : (
      <span className="text-xs text-muted-foreground">暂不支持测速</span>
    )
  const again = result?.status === "ok"
  const label = again
    ? "重测"
    : result
      ? "重试"
      : dedicated
        ? "测速默认模型"
        : "测速"
  const action = (
    <Button
      type="button"
      size={again ? "icon-xs" : "xs"}
      variant={dedicated ? "outline" : "ghost"}
      disabled={disabled || s.queueChanged || s.running || !!s.blocked}
      aria-label={t(label) + " " + model}
      title={t(label)}
      onClick={() => void s.single(model)}
    >
      {again ? <RotateCwIcon /> : t(label)}
    </Button>
  )
  return s.blocked ? <Hint text={t(s.blocked)}>{action}</Hint> : action
}
export function DefaultSpeed({ speed, model }: RowProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/75 bg-muted/30 px-3.5 py-2.5 text-xs">
      <span className="min-w-0 truncate">
        默认模型：{model || "跟随 CLI 默认"}
      </span>
      <SpeedAction speed={speed} model={model} dedicated />
      <SpeedValue speed={speed} model={model} />
    </div>
  )
}

export function SpeedProgress({
  speed: s,
  showSort,
}: {
  speed: ModelSpeed
  showSort: boolean
}) {
  const { t } = useI18n()
  const b = s.batch
  if (!b) return null
  const stale = b.revision !== s.revision
  return (
    <div
      aria-live="polite"
      className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-[10px] bg-card px-3 py-2 text-xs tabular-nums shadow-(shadow:--surface-shadow)"
    >
      {s.running ? (
        <>
          <Spinner className="size-3 text-info-foreground" />
          <span className="min-w-0 truncate">
            {t("正在串行测速")} {Math.min(b.completed + 1, b.models.length)} /{" "}
            {b.models.length} · {b.models[b.completed]}
          </span>
        </>
      ) : (
        <strong>{b.state === "done" ? "测速完成" : "已停止"}</strong>
      )}
      {stale ? (
        <Badge variant="warning">配置已变</Badge>
      ) : (
        b.dirty && <Badge variant="warning">基于未保存草稿</Badge>
      )}
      <span className="text-success-foreground">成功 {b.succeeded}</span>
      <span>失败 {b.failed}</span>
      {b.message && (
        <span className="text-destructive-foreground">{b.message}</span>
      )}
      {s.running ? (
        <>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className={cn("ml-auto", stopClass)}
            onClick={s.stop}
          >
            停止测速
          </Button>
          <div className="h-[3px] w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full origin-left bg-(--brand-dot) motion-safe:transition-transform"
              style={{
                transform: "scaleX(" + b.completed / b.models.length + ")",
              }}
            />
          </div>
        </>
      ) : (
        <>
          {!stale && b.fastest && (
            <span className="truncate">
              {t("最快首字")} {b.fastest.model} ({seconds(b.fastest.ttftMs)})
            </span>
          )}
          {showSort && !stale && (
            <>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => s.setSort("ttft")}
              >
                按首字排序
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => s.setSort("tps")}
              >
                按速率排序
              </Button>
            </>
          )}
          <Button
            type="button"
            className="ml-auto"
            variant="ghost"
            size="icon-xs"
            aria-label="关闭"
            onClick={s.hide}
          >
            <XIcon />
          </Button>
        </>
      )}
    </div>
  )
}

export function useBatchSelection(
  speed: ModelSpeed,
  list: string[],
  defaultModel: string
) {
  const { isEnglish, t } = useI18n()
  const [pick, setPick] = React.useState(false)
  const [selection, setSelection] = React.useState<string[]>([])
  const limit = speed.limit
  const quickCount = Math.min(10, limit)
  const chosen = list.filter((m) => selection.includes(m)).slice(0, limit)
  const count = chosen.length
  const exit = () => setPick(false)
  const begin = () => {
    speed.hide()
    setSelection(
      [
        ...new Set([
          ...(list.includes(defaultModel) ? [defaultModel] : []),
          ...list.slice(0, quickCount),
        ]),
      ].slice(0, quickCount)
    )
    setPick(true)
  }
  const button = !!list.length && speed.blocked !== "暂不支持测速" && !pick && (
    <Button
      type="button"
      size="sm"
      variant="secondary"
      className="h-8"
      disabled={speed.active || !!speed.blocked}
      onClick={begin}
    >
      <GaugeIcon data-icon="inline-start" />
      批量测速
    </Button>
  )
  const controls = pick && (
    <div className="flex flex-wrap items-center gap-1.5 rounded-[10px] bg-card px-3 py-2 text-xs">
      <span>
        {t("已选")} {count} / {limit}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        onClick={() => setSelection(list.slice(0, quickCount))}
      >
        {isEnglish ? `First ${quickCount}` : `前 ${quickCount} 个`}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        onClick={() =>
          setSelection(list.filter((m) => !speed.current(m)).slice(0, limit))
        }
      >
        仅未测
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        onClick={() => setSelection([])}
      >
        清空
      </Button>
      <Button
        type="button"
        className="ml-auto"
        size="xs"
        disabled={!count || count > limit || speed.active || !!speed.blocked}
        onClick={() => {
          void speed.start(chosen)
          exit()
        }}
      >
        开始测速{" (" + count + ")"}
      </Button>
      <Button type="button" size="xs" variant="ghost" onClick={exit}>
        取消
      </Button>
      {count >= limit && (
        <span className="w-full text-warning-foreground">
          {isEnglish
            ? `Up to ${limit} models per batch to avoid rate limits`
            : `单批最多 ${limit} 个，避免触发限流`}
        </span>
      )}
    </div>
  )
  return {
    controls,
    button,
    pick,
    chosen,
    toggle: (id: string) =>
      setSelection(
        chosen.includes(id)
          ? chosen.filter((m) => m !== id)
          : count < limit
            ? [...chosen, id]
            : chosen
      ),
  }
}
