import * as React from "react"
import { RefreshCwIcon } from "lucide-react"
import { gatewayApi } from "@/lib/gateway-api"
import {
  agentName,
  canRelease,
  duration,
  releasePlan,
  sumMemory,
  type AgentInstance,
  type AgentSnapshot,
} from "@/lib/agent-resources"
import { formatDiskBytes } from "@/lib/managed-workspace-root"
import { useI18n } from "@/lib/i18n"
import { CatalogSearch } from "@/components/catalog-controls"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip"
import { Spinner } from "@/components/ui/spinner"

const memory = (n: number | null) => (n == null ? "—" : formatDiskBytes(n))
const cpu = (n: number | null) => (n == null ? "—" : n.toFixed(1) + "%")
const states = {
  all: "全部",
  running: "运行中",
  idle: "空闲",
  waiting_approval: "等待审批",
}
const columns = [
  "智能体 / 引擎",
  "状态",
  "CPU%",
  "内存",
  "运行时长",
  "空闲时长",
  "子进程",
  "MCP 占用",
  "最后活动",
  "操作",
]
function reason(item: AgentInstance) {
  if (item.status === "running" || item.blockedReason === "shared_busy")
    return "正在处理任务，暂不可释放"
  if (item.blockedReason === "cooldown") return "刚结束任务，请稍后再试"
  if (!canRelease(item)) return "当前实例不可释放"
  return item.kind === "shared_runtime" ? "共享进程仅支持单独释放" : ""
}

export function AgentResourceMonitorCard() {
  const { t, dateLocale } = useI18n()
  const relative = React.useMemo(
    () => new Intl.RelativeTimeFormat(dateLocale),
    [dateLocale]
  )
  const [data, setData] = React.useState<AgentSnapshot>()
  const [error, setError] = React.useState(false)
  const [loading, setLoading] = React.useState(true)
  const [query, setQuery] = React.useState("")
  const [filter, setFilter] = React.useState("all")
  const [sort, setSort] = React.useState("totalRssBytes")
  const [auto, setAuto] = React.useState(false)
  const [plan, setPlan] = React.useState<ReturnType<typeof releasePlan>>(null)
  const [busy, setBusy] = React.useState(false)
  const [notice, setNotice] = React.useState("")
  const lock = React.useRef(false)
  const current = React.useRef<AbortController | null>(null)
  const load = React.useCallback(async (refresh = false) => {
    current.current?.abort()
    const ctrl = new AbortController()
    current.current = ctrl
    setLoading(true)
    try {
      const next = await gatewayApi.getAgentResources(refresh, ctrl.signal)
      if (!ctrl.signal.aborted) {
        setData(next)
        setError(false)
      }
    } catch {
      if (!ctrl.signal.aborted) setError(true)
    } finally {
      if (!ctrl.signal.aborted) setLoading(false)
    }
  }, [])
  React.useEffect(() => {
    void load()
    return () => {
      current.current?.abort()
      current.current = null
    }
  }, [load])
  React.useEffect(() => {
    if (!auto || plan || busy || loading) return
    const timer = window.setInterval(() => {
      if (!document.hidden && document.hasFocus()) void load()
    }, 15000)
    return () => window.clearInterval(timer)
  }, [auto, plan, busy, loading, load])
  async function execute() {
    if (!plan || lock.current) return
    lock.current = true
    setBusy(true)
    try {
      const res = await gatewayApi.releaseAgentResources(plan.body)
      setNotice(
        [
          t("已释放") + " " + res.released.length,
          memory(res.estimatedReclaimBytes),
          res.skipped.length ? t("已跳过") + " " + res.skipped.length : "",
          res.errors.length
            ? t("释放失败，请重试") + " " + res.errors.length
            : "",
        ]
          .filter(Boolean)
          .join(" · ")
      )
    } catch (e) {
      setNotice(
        t(
          (e as { status?: number })?.status === 409
            ? "正在释放，请稍后再试"
            : "释放失败，请重试"
        )
      )
    } finally {
      setPlan(null)
      if (current.current) await load(true)
      lock.current = false
      setBusy(false)
    }
  }
  const s = data?.summary
  const all = data ? releasePlan(data) : null
  const disabled = busy || loading || error || data?.stale
  const rows = React.useMemo(() => {
    const metric = (i: AgentInstance) =>
      sort === "idleMs"
        ? i.status === "idle"
          ? i.idleMs
          : -1
        : sort === "cpuPercent"
          ? (i.cpuPercent ?? -1)
          : (i.totalRssBytes ?? -1)
    return (data?.items ?? [])
      .filter(
        (i) =>
          (filter === "all" || i.status === filter) &&
          (agentName(i) + " " + i.provider)
            .toLowerCase()
            .includes(query.trim().toLowerCase())
      )
      .sort((a, b) => metric(b) - metric(a))
  }, [data, query, filter, sort])
  const single = plan?.body.scope === "instance"
  return (
    <div className="@container mx-auto flex w-full max-w-7xl flex-col gap-4 pb-8 text-xs tabular-nums">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">智能体资源监控</h2>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5">
            <Switch size="sm" checked={auto} onCheckedChange={setAuto} />
            自动刷新
          </label>
          <Button
            size="icon-sm"
            variant="outline"
            aria-label="刷新"
            title={
              data ? new Date(data.sampledAt).toLocaleTimeString() : t("刷新")
            }
            disabled={busy || loading}
            onClick={() => void load(true)}
          >
            {loading ? <Spinner /> : <RefreshCwIcon />}
          </Button>
          <Button
            size="sm"
            disabled={disabled || !all}
            onClick={() => setPlan(all)}
          >
            {t("释放全部空闲实例")} ({all?.items.length ?? 0})
          </Button>
        </div>
      </div>
      {s && data && (
        <div className="grid grid-cols-2 gap-2 @2xl:grid-cols-4">
          {[
            [
              "总内存占用",
              memory(s.totalRssBytes),
              t("可释放") + " " + memory(all?.bytes ?? null),
            ],
            [
              "总 CPU 占用",
              cpu(s.totalCpuPercent),
              new Date(data.sampledAt).toLocaleTimeString(),
            ],
            [
              "智能体实例",
              s.totalInstances,
              t("运行中") +
                " " +
                s.runningCount +
                " · " +
                t("空闲") +
                " " +
                s.idleCount,
            ],
            [
              "MCP 总占用",
              memory(sumMemory(data.items.map((i) => i.mcpRssBytes))),
              s.mcpProcessCount + " " + t("子进程"),
            ],
          ].map(([label, value, sub]) => (
            <div
              key={label}
              className="flex flex-col gap-1 rounded-xl border bg-card p-3 text-muted-foreground"
            >
              <span>{label}</span>
              <strong className="text-xl text-foreground">{value}</strong>
              <span>{sub}</span>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <CatalogSearch
          value={query}
          onChange={setQuery}
          placeholder="搜索智能体或引擎"
        />
        <div className="flex flex-wrap rounded-lg bg-muted p-0.5">
          {Object.entries(states).map(([key, value]) => (
            <Button
              key={key}
              size="xs"
              variant={filter === key ? "outline" : "ghost"}
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
            >
              {value}
            </Button>
          ))}
        </div>
        <select
          className="h-8 rounded-lg border bg-background px-2"
          aria-label="排序"
          value={sort}
          onChange={(e) => setSort(e.target.value)}
        >
          <option value="totalRssBytes">内存从高到低</option>
          <option value="cpuPercent">CPU 从高到低</option>
          <option value="idleMs">空闲时长</option>
        </select>
      </div>
      {notice && <div role="status">{notice}</div>}
      {(error || data?.stale) && (
        <div role="alert" className="text-destructive">
          资源数据暂不可用，请刷新重试
        </div>
      )}
      {data?.metricsMode === "degraded" && (
        <div role="status">部分资源指标暂不可用</div>
      )}
      {data && !rows.length && (
        <div className="py-8 text-center">
          {data.items.length ? (
            <>
              <span>没有匹配的智能体</span>{" "}
              <Button
                variant="outline"
                size="xs"
                onClick={() => {
                  setQuery("")
                  setFilter("all")
                }}
              >
                重置筛选
              </Button>
            </>
          ) : (
            "暂无智能体实例"
          )}
        </div>
      )}
      {data && !!rows.length && (
        <table className="block w-full text-left @[960px]:table">
          <thead className="hidden bg-muted/60 text-muted-foreground @[960px]:table-header-group">
            <tr>
              {columns.map((c) => (
                <th key={c} className="px-2 py-2 font-medium whitespace-nowrap">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="grid gap-2 @[960px]:table-row-group @xl:grid-cols-2">
            {rows.map((i) => {
              // idleMs 以查询时刻为基准，采样时间可能来自缓存。仅对空闲实例显示相对时间。
              const lastActive =
                i.status === "idle" && Number.isFinite(i.idleMs)
                  ? i.idleMs < 60000
                    ? relative.format(-Math.floor(i.idleMs / 1000), "second")
                    : relative.format(-Math.floor(i.idleMs / 60000), "minute")
                  : "—"
              const tip = reason(i)
              const action = (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={disabled || !canRelease(i)}
                  onClick={() => setPlan(releasePlan(data, i.instanceId))}
                >
                  释放
                </Button>
              )
              const values = [
                <div
                  key="name"
                  className="max-w-44 truncate font-medium"
                  title={agentName(i)}
                >
                  {agentName(i)}
                  <div className="truncate text-muted-foreground">
                    {i.provider} {i.kind === "shared_runtime" && t("共享进程")}
                  </div>
                </div>,
                <span
                  key="status"
                  className={
                    i.status === "running"
                      ? "text-primary"
                      : "text-muted-foreground"
                  }
                >
                  {states[i.status]}
                </span>,
                cpu(i.cpuPercent),
                <span
                  key="rss"
                  className={
                    (i.totalRssBytes ?? 0) >= 1.5 * 1024 ** 3
                      ? "text-warning-foreground"
                      : ""
                  }
                >
                  {memory(i.totalRssBytes)}
                </span>,
                duration(i.uptimeMs),
                i.status === "idle" ? duration(i.idleMs) : "—",
                i.childCount,
                <span
                  key="mcp"
                  title={i.mcpServers
                    ?.map((m) => m.name + " " + memory(m.rssBytes))
                    .join("\n")}
                >
                  {memory(i.mcpRssBytes)} ({i.mcpCount})
                </span>,
                <time key="last" title={i.lastActivityAt}>
                  {i.lastActivityAt
                    ? new Date(i.lastActivityAt).toLocaleTimeString()
                    : lastActive}
                </time>,
                tip ? (
                  <Tooltip key="action">
                    <TooltipTrigger
                      render={<span tabIndex={0} aria-label={tip} />}
                    >
                      {action}
                    </TooltipTrigger>
                    <TooltipContent>{tip}</TooltipContent>
                  </Tooltip>
                ) : (
                  action
                ),
              ]
              return (
                <tr
                  key={i.instanceId}
                  className="grid grid-cols-2 items-center gap-1 rounded-lg border p-2 hover:bg-muted/30 @[960px]:table-row @[960px]:border-x-0 @[960px]:border-t-0"
                >
                  {values.map((v, index) => (
                    <td
                      key={columns[index]}
                      className="min-w-0 px-2 py-1 @[960px]:py-2"
                    >
                      {index > 1 && index < 9 && (
                        <div className="text-muted-foreground @[960px]:hidden">
                          {columns[index]}
                        </div>
                      )}
                      {v}
                    </td>
                  ))}
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      {plan && (
        <ConfirmAlertDialog
          open
          onOpenChange={(next) => {
            if (!next && !lock.current) setPlan(null)
          }}
          title={
            single
              ? t("释放实例") + " · " + agentName(plan.items[0])
              : t("释放全部空闲实例") + " (" + plan.items.length + ")"
          }
          description={[
            plan.items[0].kind === "shared_runtime"
              ? t("共享进程将一并回收。")
              : "",
            t("仅回收空闲进程，会话与记忆记录完全保留。"),
            plan.bytes != null ? t("预计回收") + " " + memory(plan.bytes) : "",
          ]
            .filter(Boolean)
            .join(" ")}
          confirmLabel={single ? "确认释放" : "全部释放"}
          pending={busy}
          onConfirm={execute}
        />
      )}
    </div>
  )
}
