import { Alert, AlertDescription } from "@/components/ui/alert"
import * as React from "react"
import {
  ActivityIcon,
  AlertTriangleIcon,
  CheckCircle2Icon,
  SaveIcon,
  ZapIcon,
} from "lucide-react"
import {
  ModelPickerPopover,
  useModelCatalog,
  type ModelPickerValue,
} from "@/components/model-picker-popover"
import { formatScheduleTime } from "@/components/target-schedules-panel"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import {
  gatewayApi,
  type TaskBot,
  type TaskBotHeartbeatConfig,
  type TaskBotHeartbeatRunRecord,
  type TaskBotHeartbeatState,
} from "@/lib/gateway-api"
import { platformApi, type NotificationChannelItem } from "@/lib/platform-api"

function heartbeatStatusLabel(status?: string): { text: string; tone: "ok" | "alert" | "muted" | "error" | "running" } {
  switch (status) {
    case "running":
      return { text: "巡检中", tone: "running" }
    case "ok_silent":
      return { text: "正常（已静默）", tone: "ok" }
    case "alerted":
      return { text: "已汇报提醒", tone: "alert" }
    case "skipped_busy":
      return { text: "忙时跳过", tone: "muted" }
    case "skipped_quiet_hours":
      return { text: "静默时段跳过", tone: "muted" }
    case "skipped_empty":
      return { text: "清单为空跳过", tone: "muted" }
    case "failed":
      return { text: "执行失败", tone: "error" }
    default:
      return { text: status || "待巡检", tone: "muted" }
  }
}

export function TaskBotHeartbeatPanel({
  bot,
  onUpdated,
}: {
  bot: TaskBot
  onUpdated: () => Promise<void>
}) {
  const catalog = useModelCatalog()
  const [loading, setLoading] = React.useState(true)
  const [state, setState] = React.useState<TaskBotHeartbeatState | null>(bot.heartbeatState ?? null)
  const [channels, setChannels] = React.useState<NotificationChannelItem[]>([])
  const [checklist, setChecklist] = React.useState("")
  const [savingConfig, setSavingConfig] = React.useState(false)
  const [savingChecklist, setSavingChecklist] = React.useState(false)
  const [runningNow, setRunningNow] = React.useState(false)

  const [enabled, setEnabled] = React.useState(Boolean(bot.heartbeat?.enabled))
  const [intervalMinutes, setIntervalMinutes] = React.useState(bot.heartbeat?.intervalMinutes ?? 30)
  const [activeHoursEnabled, setActiveHoursEnabled] = React.useState(
    bot.heartbeat?.activeHours?.enabled !== false
  )
  const [startHour, setStartHour] = React.useState(bot.heartbeat?.activeHours?.start || "09:00")
  const [endHour, setEndHour] = React.useState(bot.heartbeat?.activeHours?.end || "22:00")
  const [skipWhenBusy, setSkipWhenBusy] = React.useState(bot.heartbeat?.skipWhenBusy !== false)
  const [useCustomPatrolModel, setUseCustomPatrolModel] = React.useState(
    Boolean(bot.heartbeat?.patrolModel || bot.heartbeat?.patrolProvider)
  )
  const [patrolModel, setPatrolModel] = React.useState<ModelPickerValue>({
    provider: bot.heartbeat?.patrolProvider || bot.provider || "",
    providerConfigId: bot.heartbeat?.patrolProviderConfigId,
    model: bot.heartbeat?.patrolModel || "",
  })
  const [channelIds, setChannelIds] = React.useState<string[]>(
    bot.heartbeat?.notificationChannelIds || []
  )

  const syncFromConfig = React.useCallback(
    (hb: TaskBotHeartbeatConfig) => {
      setEnabled(Boolean(hb.enabled))
      setIntervalMinutes(hb.intervalMinutes || 30)
      setActiveHoursEnabled(hb.activeHours?.enabled !== false)
      setStartHour(hb.activeHours?.start || "09:00")
      setEndHour(hb.activeHours?.end || "22:00")
      setSkipWhenBusy(hb.skipWhenBusy !== false)
      setUseCustomPatrolModel(Boolean(hb.patrolModel || hb.patrolProvider))
      setPatrolModel({
        provider: hb.patrolProvider || bot.provider || "",
        providerConfigId: hb.patrolProviderConfigId,
        model: hb.patrolModel || "",
      })
      setChannelIds(hb.notificationChannelIds || [])
    },
    [bot.provider]
  )

  const load = React.useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true)
      try {
        const [hbResp, chResp] = await Promise.all([
          gatewayApi.getTaskBotHeartbeat(bot.id),
          platformApi.listNotificationChannels().catch(() => ({ ok: true, channels: [] })),
        ])
        setState(hbResp.state)
        if (!silent) {
          syncFromConfig(hbResp.heartbeat)
          setChecklist(hbResp.checklist || "")
        }
        setChannels((chResp.channels || []).filter((c) => c.enabled && c.recipientConfigured))
      } catch {
        // 忽略单次拉取失败
      } finally {
        if (!silent) setLoading(false)
      }
    },
    [bot.id, syncFromConfig]
  )

  React.useEffect(() => {
    void load()
  }, [load])

  React.useEffect(() => {
    if (!state?.running) return
    const timer = window.setInterval(() => void load(true), 3500)
    return () => window.clearInterval(timer)
  }, [state?.running, load])

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault()
    if (savingConfig) return
    setSavingConfig(true)
    try {
      await gatewayApi.updateTaskBot(bot.id, {
        heartbeat: {
          enabled,
          intervalMinutes: Math.max(5, Math.min(1440, Math.round(intervalMinutes) || 30)),
          activeHours: {
            enabled: activeHoursEnabled,
            start: startHour,
            end: endHour,
            timezone: "Asia/Shanghai",
          },
          isolatedSession: true,
          skipWhenBusy,
          patrolProvider: useCustomPatrolModel && patrolModel.provider ? patrolModel.provider : null,
          patrolProviderConfigId:
            useCustomPatrolModel && patrolModel.providerConfigId
              ? patrolModel.providerConfigId
              : null,
          patrolModel: useCustomPatrolModel && patrolModel.model ? patrolModel.model : null,
          notificationChannelIds: channelIds,
        },
      })
      toast.add({ title: "主动巡检配置已保存", type: "success" })
      await Promise.all([load(true), onUpdated()])
    } catch (err) {
      toast.add({
        title: "保存巡检配置失败",
        description: err instanceof Error ? err.message : "请检查时间格式与参数",
        type: "error",
      })
    } finally {
      setSavingConfig(false)
    }
  }

  async function handleSaveChecklist() {
    if (savingChecklist) return
    setSavingChecklist(true)
    try {
      await gatewayApi.saveTaskBotFiles(bot.id, { heartbeat: checklist })
      toast.add({ title: "巡检清单（HEARTBEAT.md）已保存", type: "success" })
      await load(true)
    } catch (err) {
      toast.add({
        title: "保存巡检清单失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setSavingChecklist(false)
    }
  }

  async function handleRunNow() {
    if (runningNow) return
    setRunningNow(true)
    try {
      const resp = await gatewayApi.runTaskBotHeartbeatNow(bot.id)
      setState(resp.state)
      const label = heartbeatStatusLabel(resp.run.status).text
      toast.add({
        title: `主动巡检完成：${label}`,
        description: resp.run.summary || resp.run.errorMessage,
        type: resp.run.status === "failed" ? "error" : "success",
      })
      await onUpdated()
    } catch (err) {
      toast.add({
        title: "触发巡检失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setRunningNow(false)
    }
  }

  const recentRuns: TaskBotHeartbeatRunRecord[] = state?.recentRuns ?? []

  return (
    <div className="tonal-form flex tonal-form flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ActivityIcon className="size-4 text-primary" />
          <h3 className="px-1 text-xs font-medium text-muted-foreground">主动巡检（Heartbeat）</h3>
          {state?.running ? (
            <Badge variant="success" className="gap-1.5 text-[11px]">
              <span className="size-1.5 animate-pulse rounded-full bg-success" />
              运行中
            </Badge>
          ) : enabled ? (
            <Badge variant="secondary" className="text-[11px]">
              调度中 · 每 {intervalMinutes} 分钟
            </Badge>
          ) : (
            <Badge variant="outline" className="text-[11px] text-muted-foreground">
              未开启
            </Badge>
          )}
        </div>
        <Button
          type="button"
          size="xs"
          variant="secondary"
          disabled={runningNow || Boolean(state?.running)}
          onClick={handleRunNow}
        >
          {runningNow || state?.running ? (
            <Spinner className="size-3" />
          ) : (
            <ZapIcon className="size-3.5" />
          )}
          立即巡检一次
        </Button>
      </div>

      {state?.autoPausedReason && (
        <Alert variant="destructive">
          <AlertTriangleIcon />
          <AlertDescription>{state.autoPausedReason}</AlertDescription>
        </Alert>

      )}

      {loading ? (
        <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
          <Spinner className="size-3.5" />
          正在加载巡检配置…
        </div>
      ) : (
        <>
          <form
            onSubmit={handleSaveConfig}
            className="flex flex-col gap-4 rounded-xl tonal-surface p-4"
          >
            <Label
              htmlFor="hb-enabled"
              className="flex cursor-pointer items-center justify-between gap-4 font-normal"
            >
              <div>
                <div className="text-sm font-medium">启用周期主动巡检</div>
                <p className="text-xs text-muted-foreground">
                  使用隔离轻量上下文按清单检查；无异常自动静默（HEARTBEAT_OK），仅发现问题时上屏提醒。
                </p>
              </div>
              <Switch id="hb-enabled" checked={enabled} onCheckedChange={setEnabled} />
            </Label>

            <FieldGroup>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel>巡检间隔（分钟）</FieldLabel>
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      min={5}
                      max={1440}
                      value={intervalMinutes}
                      onChange={(e) => setIntervalMinutes(Number(e.target.value) || 30)}
                      className="w-24 font-mono"
                    />
                    <div className="flex gap-1">
                      {[15, 30, 60].map((m) => (
                        <Button
                          key={m}
                          type="button"
                          size="xs"
                          variant={intervalMinutes === m ? "secondary" : "ghost"}
                          onClick={() => setIntervalMinutes(m)}
                        >
                          {m}m
                        </Button>
                      ))}
                    </div>
                  </div>
                </Field>

                <Field>
                  <div className="flex items-center justify-between">
                    <FieldLabel htmlFor="hb-active-hours">活跃时段（Asia/Shanghai）</FieldLabel>
                    <Switch
                      id="hb-active-hours"
                      checked={activeHoursEnabled}
                      onCheckedChange={setActiveHoursEnabled}
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <Input
                      type="time"
                      value={startHour}
                      disabled={!activeHoursEnabled}
                      onChange={(e) => setStartHour(e.target.value)}
                      className="font-mono"
                    />
                    <span className="text-xs text-muted-foreground">至</span>
                    <Input
                      type="time"
                      value={endHour}
                      disabled={!activeHoursEnabled}
                      onChange={(e) => setEndHour(e.target.value)}
                      className="font-mono"
                    />
                  </div>
                </Field>
              </div>

              <Label
                htmlFor="hb-skip-busy"
                className="flex cursor-pointer flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/30 px-3 py-2 font-normal"
              >
                <div className="text-xs">
                  <span className="font-medium">忙时自动跳过</span>
                  <span className="ml-2 text-muted-foreground">
                    智能体正在回复对话或执行任务时跳过本次巡检
                  </span>
                </div>
                <Switch id="hb-skip-busy" checked={skipWhenBusy} onCheckedChange={setSkipWhenBusy} />
              </Label>

              <div className="flex flex-col gap-2">
                <Label
                  htmlFor="hb-custom-patrol-model"
                  className="flex cursor-pointer items-center justify-between gap-3 font-normal"
                >
                  <span className="text-xs font-medium">巡检专用轻量模型（可选）</span>
                  <Switch
                    id="hb-custom-patrol-model"
                    checked={useCustomPatrolModel}
                    onCheckedChange={setUseCustomPatrolModel}
                  />
                </Label>
                {useCustomPatrolModel && (
                  <div>
                    <ModelPickerPopover
                      catalog={catalog}
                      value={patrolModel}
                      onChange={setPatrolModel}
                    />
                    <FieldDescription className="mt-1">
                      可选用更快更低成本的模型做日常巡检初筛；关闭时沿用智能体默认模型。
                    </FieldDescription>
                  </div>
                )}
              </div>

              {channels.length > 0 && (
                <Field>
                  <FieldLabel>发现提醒时同步推送到通知渠道</FieldLabel>
                  <div className="flex flex-wrap gap-1.5">
                    {channels.map((ch) => {
                      const active = channelIds.includes(ch.id)
                      return (
                        <Button
                          key={ch.id}
                          type="button"
                          size="xs"
                          variant={active ? "secondary" : "outline"}
                          onClick={() =>
                            setChannelIds((prev) =>
                              prev.includes(ch.id)
                                ? prev.filter((id) => id !== ch.id)
                                : [...prev, ch.id]
                            )
                          }
                        >
                          {ch.name}
                        </Button>
                      )
                    })}
                  </div>
                </Field>
              )}
            </FieldGroup>

            <div className="flex items-center justify-between gap-2 pt-1 text-xs text-muted-foreground">
              <span>
                {state?.nextRunAt && enabled
                  ? `下次巡检：${formatScheduleTime(state.nextRunAt)}`
                  : state?.lastRunAt
                    ? `上次巡检：${formatScheduleTime(state.lastRunAt)}`
                    : "开启并填写巡检清单后将按周期自动运行"}
              </span>
              <Button type="submit" size="xs" disabled={savingConfig}>
                {savingConfig ? <Spinner className="size-3" /> : <SaveIcon className="size-3.5" />}
                保存配置
              </Button>
            </div>
          </form>

          {/* HEARTBEAT.md 巡检清单编辑 */}
          <div className="flex flex-col gap-2 rounded-xl tonal-surface p-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-sm font-medium">巡检清单（HEARTBEAT.md）</div>
                <p className="text-xs text-muted-foreground">
                  每轮心跳按此清单逐项核查；清单无实质检查项时自动零消耗跳过。
                </p>
              </div>
              <Button
                type="button"
                size="xs"
                variant="secondary"
                disabled={savingChecklist}
                onClick={handleSaveChecklist}
              >
                {savingChecklist ? <Spinner className="size-3" /> : <SaveIcon className="size-3.5" />}
                保存清单
              </Button>
            </div>
            <Textarea
              rows={6}
              value={checklist}
              onChange={(e) => setChecklist(e.target.value)}
              className="font-mono text-xs leading-relaxed"
              placeholder={"## 巡检清单\n- 检查最近构建状态是否有失败\n- 检查今日到期事项并提醒"}
            />
          </div>

          {/* 最近巡检记录 */}
          {recentRuns.length > 0 && (
            <div className="flex flex-col gap-2">
              <div className="text-xs font-medium text-muted-foreground">
                最近巡检记录（共 {recentRuns.length} 次）
              </div>
              <div className="flex flex-col gap-1.5">
                {recentRuns.slice(0, 8).map((run) => {
                  const badge = heartbeatStatusLabel(run.status)
                  return (
                    <div
                      key={run.id}
                      className="flex items-start justify-between gap-3 rounded-lg bg-muted/30 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {formatScheduleTime(run.startedAt)}
                          </span>
                          <Badge
                            variant={
                              badge.tone === "ok" || badge.tone === "running"
                                ? "success"
                                : badge.tone === "alert"
                                  ? "warning"
                                  : badge.tone === "error"
                                    ? "destructive"
                                    : "outline"
                            }
                            className="text-[11px]"
                          >
                            {badge.tone === "ok" && <CheckCircle2Icon className="mr-1 size-3" />}
                            {badge.text}
                          </Badge>
                          {run.totalTokens ? (
                            <span className="text-[11px] text-muted-foreground tabular-nums">
                              {run.totalTokens.toLocaleString()} tokens
                            </span>
                          ) : null}
                        </div>
                        {(run.summary || run.errorMessage) && (
                          <p className="mt-1 line-clamp-2 text-muted-foreground">
                            {run.errorMessage || run.summary}
                          </p>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
