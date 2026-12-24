import { MetaText, StatusDot } from "@/components/ui/tag-meta"
import * as React from "react"
import {
  BellIcon,
  BotIcon,
  CalendarClockIcon,
  DownloadIcon,
  FileTextIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  SendIcon,
  SquareIcon,
  Trash2Icon,
  UsersIcon,
  ZapIcon,
} from "lucide-react"
import { ModelBrandIcon } from "@/components/model-brand-icon"
import {
  ModelPickerPopover,
  useModelCatalog,
  type ModelPickerValue,
} from "@/components/model-picker-popover"
import { WorkspacePathField } from "@/components/session-extras"
import {
  formatScheduleTrigger,
  isScheduleRunning,
} from "@/components/target-schedules-panel"
import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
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
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { toast } from "@/components/ui/toast"
import { getConsoleDateLocale, useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import {
  platformApi,
  type ChannelPluginItem,
  type NotificationChannelItem,
  type ScheduleItem,
  type ScheduleOptionsResponse,
  type ScheduleRunItem,
} from "@/lib/platform-api"

function scheduleModeLabel(s: ScheduleItem): string {
  if (s.executionMode === "taskbot") {
    return s.targetBotName ? `智能体 · ${s.targetBotName}` : "智能体"
  }
  if (s.executionMode === "botgroup") {
    return s.targetGroupName ? `协作群 · ${s.targetGroupName}` : "协作群"
  }
  if (s.executionMode === "development") return "研发会话"
  if (s.executionMode === "heartbeat") return "会话续跑"
  return "日常助手"
}

function defaultOnceDateTimeLocal(): string {
  const date = new Date(Date.now() + 30 * 60_000)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

type Selection =
  | { kind: "schedule"; id: string }
  | { kind: "channels" }

function formatDateTime(iso?: string): string {
  if (!iso) return "—"
  try {
    return new Date(iso).toLocaleString(getConsoleDateLocale(), {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
  } catch {
    return iso
  }
}

export function AutomationView() {
  const { t } = useI18n()
  const catalog = useModelCatalog()
  const [schedules, setSchedules] = React.useState<ScheduleItem[]>([])
  const [channels, setChannels] = React.useState<NotificationChannelItem[]>([])
  const [plugins, setPlugins] = React.useState<ChannelPluginItem[]>([])
  const [scheduleOptions, setScheduleOptions] = React.useState<ScheduleOptionsResponse>({})
  const [runs, setRuns] = React.useState<ScheduleRunItem[]>([])
  const [loading, setLoading] = React.useState(true)
  const [selection, setSelection] = React.useState<Selection>({ kind: "channels" })
  const [actionBusy, setActionBusy] = React.useState(false)
  const [channelBusyId, setChannelBusyId] = React.useState("")
  const [pluginBusyId, setPluginBusyId] = React.useState("")
  const [pendingDeleteChannel, setPendingDeleteChannel] =
    React.useState<NotificationChannelItem | null>(null)
  const [pendingDeleteSchedule, setPendingDeleteSchedule] = React.useState<ScheduleItem | null>(
    null
  )

  // 新建 / 编辑定时任务弹窗
  const [editorMode, setEditorMode] = React.useState<"create" | "edit" | null>(null)
  const [edName, setEdName] = React.useState("")
  const [edTriggerType, setEdTriggerType] = React.useState<"cron" | "once" | "interval">("cron")
  const [edCron, setEdCron] = React.useState("0 9 * * *")
  const [edRunAtLocal, setEdRunAtLocal] = React.useState(defaultOnceDateTimeLocal)
  const [edIntervalMinutes, setEdIntervalMinutes] = React.useState(60)
  const [edMode, setEdMode] = React.useState<"assistant" | "development" | "taskbot" | "botgroup">(
    "taskbot"
  )
  const [edWorkspace, setEdWorkspace] = React.useState("")
  const [edTargetBotId, setEdTargetBotId] = React.useState("")
  const [edTargetGroupId, setEdTargetGroupId] = React.useState("")
  const [edDeliveryMode, setEdDeliveryMode] = React.useState<"source_session" | "isolated">(
    "source_session"
  )
  const [edChannelIds, setEdChannelIds] = React.useState<string[]>([])
  const [edPrompt, setEdPrompt] = React.useState("")
  const [edModel, setEdModel] = React.useState<ModelPickerValue>({
    provider: "",
    model: "",
  })
  const [savingSchedule, setSavingSchedule] = React.useState(false)

  // 执行详情抽屉
  const [runDetail, setRunDetail] = React.useState<{
    open: boolean
    loading: boolean
    run: ScheduleRunItem | null
    output: string
    error: string
  }>({ open: false, loading: false, run: null, output: "", error: "" })

  const loadAll = React.useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const [schedResp, chResp, plugResp, optResp] = await Promise.all([
        platformApi.listSchedules(),
        platformApi.listNotificationChannels().catch(() => ({ ok: true, channels: [] })),
        platformApi.listChannelPlugins().catch(() => ({ ok: true, plugins: [] })),
        platformApi.getScheduleOptions().catch(() => ({})),
      ])
      const nextScheds = schedResp.items || []
      setSchedules(nextScheds)
      setChannels(chResp.channels || [])
      setPlugins(plugResp.plugins || [])
      setScheduleOptions(optResp || {})
      setSelection((prev) => {
        if (prev.kind === "schedule" && nextScheds.some((s) => s.id === prev.id)) return prev
        if (nextScheds.length > 0) return { kind: "schedule", id: nextScheds[0].id }
        return { kind: "channels" }
      })
    } catch (err) {
      if (!silent) {
        toast.add({
          title: "加载自动化配置失败",
          description: err instanceof Error ? err.message : "请稍后重试",
          type: "error",
        })
      }
    } finally {
      if (!silent) setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    void loadAll()
  }, [loadAll])

  // 当存在正在运行的定时任务时自动 4 秒刷新运行态和执行历史
  const hasRunningSchedule = React.useMemo(() => schedules.some(isScheduleRunning), [schedules])
  const selectedSchedule =
    selection.kind === "schedule"
      ? schedules.find((s) => s.id === selection.id) ?? null
      : null
  const selectedScheduleId = selectedSchedule?.id ?? ""

  React.useEffect(() => {
    if (!hasRunningSchedule) return
    const timer = window.setInterval(() => {
      void loadAll(true)
      if (selectedScheduleId) {
        platformApi
          .listScheduleRuns(selectedScheduleId)
          .then((resp) => setRuns(resp.items || []))
          .catch(() => undefined)
      }
    }, 4000)
    return () => window.clearInterval(timer)
  }, [hasRunningSchedule, loadAll, selectedScheduleId])

  React.useEffect(() => {
    if (!selectedScheduleId) return
    platformApi
      .listScheduleRuns(selectedScheduleId)
      .then((resp) => setRuns(resp.items || []))
      .catch(() => setRuns([]))
  }, [selectedScheduleId])

  function openCreateSchedule() {
    const first = catalog.find((p) => p.enabled) ?? catalog[0]
    const firstBot = scheduleOptions.taskbots?.find((b) => b.enabled) ?? scheduleOptions.taskbots?.[0]
    const firstGroup =
      scheduleOptions.botgroups?.find((g) => g.enabled) ?? scheduleOptions.botgroups?.[0]
    setEdName("")
    setEdTriggerType("cron")
    setEdCron("0 9 * * *")
    setEdRunAtLocal(defaultOnceDateTimeLocal())
    setEdIntervalMinutes(60)
    setEdMode(firstBot ? "taskbot" : "assistant")
    setEdTargetBotId(firstBot?.id || "")
    setEdTargetGroupId(firstGroup?.id || "")
    setEdDeliveryMode("source_session")
    setEdChannelIds([])
    setEdWorkspace("")
    setEdPrompt("")
    setEdModel({
      provider: first?.provider || "",
      providerConfigId: first?.providerConfigId,
      model: first?.defaultModel || first?.models?.[0]?.id || "",
    })
    setEditorMode("create")
  }

  function openEditSchedule(item: ScheduleItem) {
    setEdName(item.name)
    const tType =
      item.trigger?.type === "once" || item.trigger?.type === "interval"
        ? item.trigger.type
        : "cron"
    setEdTriggerType(tType)
    setEdCron(item.trigger?.expression || "0 9 * * *")
    setEdRunAtLocal(
      item.trigger?.runAt
        ? new Date(item.trigger.runAt).toISOString().slice(0, 16)
        : defaultOnceDateTimeLocal()
    )
    setEdIntervalMinutes(
      item.trigger?.intervalSeconds ? Math.max(5, Math.round(item.trigger.intervalSeconds / 60)) : 60
    )
    const mode =
      item.executionMode === "taskbot" ||
      item.executionMode === "botgroup" ||
      item.executionMode === "development"
        ? item.executionMode
        : "assistant"
    setEdMode(mode)
    setEdTargetBotId(item.targetBotId || "")
    setEdTargetGroupId(item.targetGroupId || "")
    setEdDeliveryMode(item.deliveryMode === "isolated" ? "isolated" : "source_session")
    setEdChannelIds(item.notificationChannelIds || [])
    setEdWorkspace(item.workspacePath || "")
    setEdPrompt(item.prompt || "")
    setEdModel({
      provider: item.provider || "",
      providerConfigId: item.providerConfigId,
      model: item.model || "",
    })
    setEditorMode("edit")
  }

  async function handleSaveSchedule(e: React.FormEvent) {
    e.preventDefault()
    if (!edName.trim() || !edPrompt.trim() || savingSchedule) return
    setSavingSchedule(true)
    try {
      const payload = {
        name: edName.trim(),
        triggerType: edTriggerType,
        expression: edTriggerType === "cron" ? edCron.trim() : undefined,
        runAt: edTriggerType === "once" ? new Date(edRunAtLocal).toISOString() : undefined,
        intervalSeconds:
          edTriggerType === "interval" ? Math.max(300, Math.round(edIntervalMinutes) * 60) : undefined,
        prompt: edPrompt.trim(),
        executionMode: edMode,
        deliveryMode: edMode === "taskbot" ? edDeliveryMode : undefined,
        workspacePath: edMode === "development" ? edWorkspace.trim() || undefined : undefined,
        targetBotId: edMode === "taskbot" ? edTargetBotId || undefined : undefined,
        targetGroupId: edMode === "botgroup" ? edTargetGroupId || undefined : undefined,
        provider: edModel.provider || undefined,
        providerConfigId: edModel.providerConfigId,
        model: edModel.model || undefined,
        notificationChannelIds: edChannelIds,
      }
      if (editorMode === "edit" && selectedSchedule) {
        await platformApi.updateSchedule(selectedSchedule.id, selectedSchedule.version, payload)
        toast.add({ title: "定时任务已更新", type: "success" })
      } else {
        const resp = await platformApi.createSchedule(payload)
        toast.add({ title: "定时任务已创建", type: "success" })
        if (resp.schedule?.id) setSelection({ kind: "schedule", id: resp.schedule.id })
      }
      setEditorMode(null)
      await loadAll()
    } catch (err) {
      toast.add({
        title: editorMode === "edit" ? "更新失败" : "创建失败",
        description: err instanceof Error ? err.message : "请检查时间表达式、目标对象或目录路径",
        type: "error",
      })
    } finally {
      setSavingSchedule(false)
    }
  }

  async function handleScheduleAction(action: "pause" | "resume" | "run-once") {
    if (!selectedSchedule || actionBusy) return
    setActionBusy(true)
    try {
      await platformApi.scheduleAction(selectedSchedule.id, action, selectedSchedule.version)
      toast.add({
        title:
          action === "run-once"
            ? "已触发立即执行"
            : action === "pause"
              ? "已暂停定时任务"
              : "已恢复定时任务",
        type: "success",
      })
      await loadAll()
      const runResp = await platformApi.listScheduleRuns(selectedSchedule.id)
      setRuns(runResp.items || [])
    } catch (err) {
      toast.add({
        title: "操作失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setActionBusy(false)
    }
  }

  async function openRunDetails(run: ScheduleRunItem) {
    setRunDetail({
      open: true,
      loading: true,
      run,
      output: run.summary || "",
      error: run.error || "",
    })
    try {
      const resp = await platformApi.getScheduleRunDetails(run.id)
      setRunDetail({
        open: true,
        loading: false,
        run: resp.run || run,
        output: resp.output || resp.summary || run.summary || "暂无详细输出内容",
        error: resp.error || run.error || "",
      })
    } catch (err) {
      setRunDetail((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : prev.error || "读取详情失败",
      }))
    }
  }

  async function handleChannelAction(ch: NotificationChannelItem, action: "test" | "enable" | "disable") {
    if (channelBusyId) return
    setChannelBusyId(ch.id)
    try {
      await platformApi.channelAction(ch.id, action)
      toast.add({
        title:
          action === "test"
            ? `渠道「${ch.name}」测试发送成功`
            : action === "enable"
              ? "渠道已启用"
              : "渠道已停用",
        type: "success",
      })
      await loadAll()
    } catch (err) {
      toast.add({
        title: action === "test" ? "测试发送失败" : "更新渠道状态失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setChannelBusyId("")
    }
  }

  function handleDeleteChannel(ch: NotificationChannelItem) {
    if (channelBusyId) return
    setPendingDeleteChannel(ch)
  }

  async function confirmDeleteChannel() {
    const ch = pendingDeleteChannel
    if (!ch || channelBusyId) return
    setChannelBusyId(ch.id)
    try {
      await platformApi.deleteNotificationChannel(ch.id)
      setPendingDeleteChannel(null)
      toast.add({ title: "已删除通知渠道", type: "info" })
      await loadAll()
    } catch (err) {
      toast.add({
        title: "删除渠道失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setChannelBusyId("")
    }
  }

  async function confirmDeleteSchedule() {
    const sched = pendingDeleteSchedule
    if (!sched || actionBusy) return
    setActionBusy(true)
    try {
      await platformApi.deleteSchedule(sched.id, sched.version)
      setPendingDeleteSchedule(null)
      toast.add({ title: "已删除定时任务", type: "info" })
      await loadAll()
    } catch (err) {
      toast.add({
        title: "删除失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setActionBusy(false)
    }
  }

  async function handlePluginAction(
    pl: ChannelPluginItem,
    action: "install" | "update" | "start" | "stop" | "enable" | "disable"
  ) {
    if (pluginBusyId) return
    setPluginBusyId(pl.id)
    try {
      await platformApi.channelPluginAction(pl.id, action)
      toast.add({ title: `插件「${pl.name}」操作已完成`, type: "success" })
      await loadAll()
    } catch (err) {
      toast.add({
        title: "插件操作失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setPluginBusyId("")
    }
  }

  return (
    <div className="flex h-full min-h-0 min-w-0 overflow-hidden">
      {/* 左侧目录：定时任务 + 通知渠道 */}
      <aside className="flex w-64 shrink-0 flex-col border-r border-border/60 bg-sidebar/40">
        <div className="flex h-[52px] border-b border-border/60 shrink-0 items-center justify-between px-3">
          <div className="flex items-center gap-1.5">
            <SidebarTrigger className="-ml-1 md:hidden" />
            <h1 className="text-base font-semibold leading-[1.35] tracking-[-0.01em] text-foreground">定时任务</h1>
          </div>
          <div className="flex items-center gap-0.5">
            <Button
              size="icon-sm"
              variant="ghost"
              onClick={openCreateSchedule}
              aria-label="新建定时任务"
              title="新建定时任务"
            >
              <PlusIcon />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              onClick={() => void loadAll()}
              aria-label="刷新"
              title="刷新"
            >
              <RefreshCwIcon />
            </Button>
          </div>
        </div>

        <ScrollArea className="min-h-0 flex-1 px-2 pb-4">
          {loading ? (
            <div className="flex flex-col gap-2 p-2">
              <Skeleton className="h-11 w-full rounded-lg" />
              <Skeleton className="h-11 w-full rounded-lg" />
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-0.5">
                <div className="px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                  定时任务 ({schedules.length})
                </div>
                {schedules.length === 0 ? (
                  <p className="px-2.5 py-2 text-xs text-muted-foreground">暂无定时任务</p>
                ) : (
                  schedules.map((s) => {
                    const active = selection.kind === "schedule" && selection.id === s.id
                    const running = isScheduleRunning(s)
                    const isActive = s.status === "active"
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setSelection({ kind: "schedule", id: s.id })}
                        className={cn(
                          "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors",
                          active
                            ? "bg-accent text-accent-foreground"
                            : "text-foreground/85 hover:bg-accent/55"
                        )}
                      >
                        <span
                          className={cn(
                            "size-2 shrink-0 rounded-full",
                            running
                              ? "animate-pulse bg-success"
                              : isActive
                                ? "bg-success/80"
                                : "bg-muted-foreground/40"
                          )}
                          title={running ? "正在执行中" : isActive ? "调度中" : "已暂停/已结束"}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="truncate text-sm font-medium">{s.name}</span>
                            {running && (
                              <span className="shrink-0 text-[10px] font-medium text-success">
                                运行中
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 truncate text-[11px] text-muted-foreground">
                            <span className="truncate">{scheduleModeLabel(s)}</span>
                            <span>·</span>
                            <span className="truncate font-mono">
                              {formatScheduleTrigger(s.trigger)}
                            </span>
                          </div>
                        </div>
                      </button>
                    )
                  })
                )}
              </div>

              <div className="flex flex-col gap-0.5">
                <div className="px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                  通知与消息渠道
                </div>
                <button
                  type="button"
                  onClick={() => setSelection({ kind: "channels" })}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors",
                    selection.kind === "channels"
                      ? "bg-accent text-accent-foreground"
                      : "text-foreground/85 hover:bg-accent/55"
                  )}
                >
                  <div className="flex items-center gap-2">
                    <BellIcon className="size-4 text-muted-foreground" />
                    <span className="text-sm font-medium">通知渠道与插件</span>
                  </div>
                  <MetaText>{channels.length}</MetaText>
                </button>
              </div>
            </div>
          )}
        </ScrollArea>
      </aside>

      {/* 右侧详情区 */}
      <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        {selectedSchedule ? (
          <ScrollArea className="min-h-0 flex-1 px-6 py-6">
            <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 pb-8">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-2.5">
                    <CalendarClockIcon className="size-5 text-muted-foreground" />
                    <h2 className="text-lg font-semibold">{selectedSchedule.name}</h2>
                    {isScheduleRunning(selectedSchedule) ? (
                      <StatusDot tone="success">正在执行中</StatusDot>
                    ) : selectedSchedule.status === "active" ? (
                      <StatusDot tone="success">调度中</StatusDot>
                    ) : selectedSchedule.status === "paused" ? (
                      <StatusDot tone="warning">已暂停</StatusDot>
                    ) : (
                      <StatusDot tone="muted">已结束</StatusDot>
                    )}
                  </div>
                  {selectedSchedule.description && (
                    <p className="text-xs text-muted-foreground">{selectedSchedule.description}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={actionBusy}
                    onClick={() => handleScheduleAction("run-once")}
                  >
                    <ZapIcon data-icon="inline-start" />
                    立即执行
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={actionBusy}
                    onClick={() => openEditSchedule(selectedSchedule)}
                  >
                    <PencilIcon data-icon="inline-start" />
                    编辑
                  </Button>
                  {selectedSchedule.status === "active" ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={actionBusy}
                      onClick={() => handleScheduleAction("pause")}
                    >
                      <PauseIcon data-icon="inline-start" />
                      暂停
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      disabled={actionBusy}
                      onClick={() => handleScheduleAction("resume")}
                    >
                      <PlayIcon data-icon="inline-start" />
                      恢复
                    </Button>
                  )}
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className="text-muted-foreground hover:text-destructive"
                    disabled={actionBusy}
                    aria-label="删除定时任务"
                    onClick={() => setPendingDeleteSchedule(selectedSchedule)}
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-4">
                <div className="flex flex-col gap-1 rounded-xl bg-muted/45 p-4">
                  <span className="text-xs text-muted-foreground">调度规则</span>
                  <span className="font-mono text-sm font-medium">
                    {formatScheduleTrigger(selectedSchedule.trigger)}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    {selectedSchedule.trigger?.timezone || "Asia/Shanghai"}
                  </span>
                </div>
                <div className="flex flex-col gap-1 rounded-xl bg-muted/45 p-4">
                  <span className="text-xs text-muted-foreground">下次计划执行</span>
                  <span className="text-sm font-medium tabular-nums">
                    {formatDateTime(selectedSchedule.nextRunAt)}
                  </span>
                </div>
                <div className="flex flex-col gap-1 rounded-xl bg-muted/45 p-4">
                  <span className="text-xs text-muted-foreground">执行目标</span>
                  <span className="flex items-center gap-1.5 text-sm font-medium">
                    {selectedSchedule.executionMode === "taskbot" ? (
                      <BotIcon className="size-3.5 text-primary" />
                    ) : selectedSchedule.executionMode === "botgroup" ? (
                      <UsersIcon className="size-3.5 text-primary" />
                    ) : null}
                    <span className="truncate">{scheduleModeLabel(selectedSchedule)}</span>
                  </span>
                  {selectedSchedule.workspacePath && (
                    <span className="truncate font-mono text-[11px] text-muted-foreground">
                      {selectedSchedule.workspacePath}
                    </span>
                  )}
                </div>
                <div className="flex flex-col gap-1 rounded-xl bg-muted/45 p-4">
                  <span className="text-xs text-muted-foreground">执行模型</span>
                  <span className="flex items-center gap-1.5 truncate font-mono text-xs font-medium">
                    <ModelBrandIcon
                      modelId={selectedSchedule.model}
                      provider={selectedSchedule.provider || selectedSchedule.providerDisplayName}
                      size={14}
                    />
                    <span className="truncate">
                      {selectedSchedule.executionMode === "botgroup"
                        ? "跟随群成员配置"
                        : selectedSchedule.model ||
                          selectedSchedule.providerDisplayName ||
                          selectedSchedule.provider ||
                          "跟随目标配置"}
                    </span>
                  </span>
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <h3 className="text-xs font-medium text-muted-foreground">任务指令</h3>
                <div className="rounded-xl bg-muted/35 p-4 text-sm leading-relaxed whitespace-pre-wrap">
                  {selectedSchedule.prompt}
                </div>
              </div>

              <Separator />

              <div className="flex flex-col gap-3">
                <h3 className="text-sm font-semibold">最近执行记录（{runs.length}）</h3>
                {runs.length === 0 ? (
                  <p className="text-sm text-muted-foreground">暂无执行历史</p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>触发时间</TableHead>
                        <TableHead>状态</TableHead>
                        <TableHead>模型</TableHead>
                        <TableHead>摘要</TableHead>
                        <TableHead className="w-20 text-right">详情</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {runs.map((run) => (
                        <TableRow
                          key={run.id}
                          className="cursor-pointer hover:bg-muted/40"
                          onClick={() => openRunDetails(run)}
                        >
                          <TableCell className="text-xs tabular-nums">
                            {formatDateTime(run.createdAt || run.plannedAt)}
                          </TableCell>
                          <TableCell>
                            <StatusDot tone={
                              run.status === "running" || run.status === "succeeded" ? "success"
                                : run.status === "failed" ? "error"
                                : run.status === "queued" || run.status === "needs_attention" ? "warning" : "muted"
                            }>
                              {run.status === "running"
                                ? "运行中"
                                : run.status === "queued"
                                  ? "排队中"
                                  : run.status === "succeeded"
                                    ? "成功"
                                    : run.status === "failed"
                                      ? "失败"
                                      : run.status === "skipped_busy"
                                        ? "忙时跳过"
                                        : run.status === "needs_attention"
                                          ? "待处理"
                                          : run.status}
                            </StatusDot>
                          </TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">
                            {run.model || run.provider || "—"}
                          </TableCell>
                          <TableCell className="max-w-sm truncate text-xs text-muted-foreground">
                            {run.error || run.errorCode || run.resultSummary || run.summary || "—"}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              onClick={(e) => {
                                e.stopPropagation()
                                void openRunDetails(run)
                              }}
                            >
                              <FileTextIcon className="size-3.5" />
                              查看
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </div>
            </div>
          </ScrollArea>
        ) : (
          <ScrollArea className="min-h-0 flex-1 px-6 py-6">
            <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 pb-8">
              <div>
                <h2 className="text-lg font-semibold">通知渠道与插件</h2>
                <p className="text-xs text-muted-foreground">
                  管理定时任务汇报与审批消息推送通道，支持启停、测试发送与插件生命周期控制。
                </p>
              </div>

              <div className="flex flex-col gap-3">
                <h3 className="text-sm font-semibold">已配置渠道（{channels.length}）</h3>
                {channels.length === 0 ? (
                  <Empty className="border-0 py-8">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <BellIcon />
                      </EmptyMedia>
                      <EmptyTitle className="text-sm">尚未配置通知渠道</EmptyTitle>
                    </EmptyHeader>
                  </Empty>
                ) : (
                  <div className="flex flex-col gap-2">
                    {channels.map((ch) => {
                      const busy = channelBusyId === ch.id
                      return (
                        <div
                          key={ch.id}
                          className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-muted/40 px-4 py-3.5"
                        >
                          <div className="flex min-w-0 flex-col gap-0.5">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-medium">{ch.name}</span>
                              <MetaText>{ch.type}</MetaText>
                              <StatusDot tone={ch.status ? "muted" : ch.enabled ? "success" : "muted"}>{ch.status || (ch.enabled ? "已启用" : "已停用")}</StatusDot>
                            </div>
                            {ch.feishu && (
                              <span className="text-xs text-muted-foreground">
                                机器人：{ch.feishu.botName || "—"} · AppID：
                                {ch.feishu.appIdMasked || "—"} · {ch.feishu.adminCount ?? 0} 位管理员
                              </span>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            <Button
                              type="button"
                              size="xs"
                              variant="secondary"
                              disabled={busy || !ch.enabled}
                              onClick={() => handleChannelAction(ch, "test")}
                            >
                              {busy ? <Spinner className="size-3" /> : <SendIcon className="size-3" />}
                              测试发送
                            </Button>
                            <Switch
                              disabled={busy}
                              checked={ch.enabled}
                              aria-label={`启用通知渠道 ${ch.name}`}
                              onCheckedChange={(checked) =>
                                handleChannelAction(ch, checked ? "enable" : "disable")
                              }
                            />
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => handleDeleteChannel(ch)}
                              className="text-muted-foreground hover:text-destructive"
                              aria-label="删除渠道"
                            >
                              <Trash2Icon />
                            </Button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {plugins.length > 0 && (
                <div className="flex flex-col gap-3">
                  <h3 className="text-sm font-semibold">渠道插件管理</h3>
                  <div className="flex flex-col gap-2">
                    {plugins.map((pl) => {
                      const busy = pluginBusyId === pl.id
                      const running = pl.workerStatus === "running" || pl.workerStatus === "ready"
                      return (
                        <div
                          key={pl.id}
                          className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-muted/30 px-4 py-3"
                        >
                          <div className="flex flex-col gap-0.5">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-medium">{pl.name}</span>
                              <StatusDot tone={pl.workerStatus === "running" ? "success" : pl.workerStatus === "error" ? "error" : "muted"}>{pl.workerStatus || (pl.installed ? "已安装" : "未安装")}</StatusDot>
                            </div>
                            <span className="font-mono text-xs text-muted-foreground">
                              {pl.packageName} · v{pl.installedVersion || pl.recommendedVersion || "—"}
                            </span>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {!pl.installed ? (
                              <Button
                                type="button"
                                size="xs"
                                disabled={busy}
                                onClick={() => handlePluginAction(pl, "install")}
                              >
                                {busy ? (
                                  <Spinner className="size-3" />
                                ) : (
                                  <DownloadIcon className="size-3" />
                                )}
                                一键安装
                              </Button>
                            ) : (
                              <>
                                {running ? (
                                  <Button
                                    type="button"
                                    size="xs"
                                    variant="ghost"
                                    disabled={busy}
                                    onClick={() => handlePluginAction(pl, "stop")}
                                  >
                                    <SquareIcon className="size-3" />
                                    停止
                                  </Button>
                                ) : (
                                  <Button
                                    type="button"
                                    size="xs"
                                    variant="secondary"
                                    disabled={busy}
                                    onClick={() => handlePluginAction(pl, "start")}
                                  >
                                    <PlayIcon className="size-3" />
                                    启动
                                  </Button>
                                )}
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="ghost"
                                  disabled={busy}
                                  onClick={() => handlePluginAction(pl, "update")}
                                >
                                  <RefreshCwIcon className="size-3" />
                                  更新
                                </Button>
                              </>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          </ScrollArea>
        )}
      </section>

      {/* 新建 / 编辑定时任务弹窗 */}
      <Dialog
        open={Boolean(editorMode)}
        onOpenChange={(o) => !savingSchedule && !o && setEditorMode(null)}
      >
        <DialogContent
          showCloseButton={!savingSchedule}
          className="flex max-h-[88vh] flex-col gap-0 p-0 sm:max-w-lg"
        >
          <DialogHeader className="shrink-0 border-b border-border/70 px-5 pt-5 pb-3.5 pr-12">
            <DialogTitle>{editorMode === "edit" ? "编辑定时任务" : "新建定时任务"}</DialogTitle>
            <DialogDescription>按 Cron 周期自动触发助手执行并汇总结果。</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveSchedule} className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              <FieldGroup>
              <Field>
                <FieldLabel htmlFor="sch-name">任务名称</FieldLabel>
                <Input
                  id="sch-name"
                  value={edName}
                  onChange={(e) => setEdName(e.target.value)}
                  placeholder="例如：每日构建与依赖巡检"
                  required
                />
              </Field>
              <Field>
                <FieldLabel>执行对象</FieldLabel>
                <ToggleGroup
                  variant="outline"
                  size="sm"
                  spacing={0}
                  aria-label="执行对象"
                  className="flex-wrap"
                  value={[edMode]}
                  onValueChange={(nextValues) => {
                    const next = nextValues[0]
                    if (
                      next === "taskbot" ||
                      next === "botgroup" ||
                      next === "assistant" ||
                      next === "development"
                    ) {
                      setEdMode(next)
                    }
                  }}
                >
                  <ToggleGroupItem value="taskbot" className="whitespace-nowrap text-xs text-muted-foreground aria-pressed:text-foreground">
                    智能体
                  </ToggleGroupItem>
                  <ToggleGroupItem value="botgroup" className="whitespace-nowrap text-xs text-muted-foreground aria-pressed:text-foreground">
                    协作群
                  </ToggleGroupItem>
                  <ToggleGroupItem value="assistant" className="whitespace-nowrap text-xs text-muted-foreground aria-pressed:text-foreground">
                    日常助手
                  </ToggleGroupItem>
                  <ToggleGroupItem value="development" className="whitespace-nowrap text-xs text-muted-foreground aria-pressed:text-foreground">
                    研发会话
                  </ToggleGroupItem>
                </ToggleGroup>
              </Field>

              {edMode === "taskbot" && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="sch-bot">目标智能体</FieldLabel>
                    <Select
                      id="sch-bot"
                      required
                      value={edTargetBotId || null}
                      items={(scheduleOptions.taskbots || []).map((bot) => ({
                        value: bot.id,
                        label: `${bot.name}${!bot.enabled ? "（已停用）" : ""}`,
                      }))}
                      onValueChange={(next) => setEdTargetBotId(next ?? "")}
                    >
                      <SelectTrigger className="h-9 w-full">
                        <SelectValue placeholder="请选择智能体" />
                      </SelectTrigger>
                      <SelectContent>
                        {(scheduleOptions.taskbots || []).map((bot) => (
                          <SelectItem key={bot.id} value={bot.id} disabled={!bot.enabled}>
                            {bot.name}
                            {!bot.enabled ? "（已停用）" : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field>
                    <FieldLabel>结果投递</FieldLabel>
                    <ToggleGroup
                      variant="outline"
                      size="sm"
                      spacing={0}
                      aria-label="结果投递"
                      value={[edDeliveryMode]}
                      onValueChange={(nextValues) => {
                        const next = nextValues[0]
                        if (next === "source_session" || next === "isolated") {
                          setEdDeliveryMode(next)
                        }
                      }}
                    >
                      <ToggleGroupItem
                        value="source_session"
                        className="whitespace-nowrap text-xs text-muted-foreground aria-pressed:text-foreground"
                      >
                        写入智能体对话
                      </ToggleGroupItem>
                      <ToggleGroupItem
                        value="isolated"
                        className="whitespace-nowrap text-xs text-muted-foreground aria-pressed:text-foreground"
                      >
                        仅记历史
                      </ToggleGroupItem>
                    </ToggleGroup>
                  </Field>
                </div>
              )}

              {edMode === "botgroup" && (
                <Field>
                  <FieldLabel htmlFor="sch-group">目标协作群</FieldLabel>
                  <Select
                    id="sch-group"
                    required
                    value={edTargetGroupId || null}
                    items={(scheduleOptions.botgroups || []).map((grp) => ({
                      value: grp.id,
                      label: `${grp.name}（${grp.memberCount} 成员）${!grp.enabled ? " · 已停用" : ""}`,
                    }))}
                    onValueChange={(next) => setEdTargetGroupId(next ?? "")}
                  >
                    <SelectTrigger className="h-9 w-full">
                      <SelectValue placeholder="请选择协作群" />
                    </SelectTrigger>
                    <SelectContent>
                      {(scheduleOptions.botgroups || []).map((grp) => (
                        <SelectItem key={grp.id} value={grp.id} disabled={!grp.enabled}>
                          {grp.name}（{grp.memberCount} 成员）
                          {!grp.enabled ? " · 已停用" : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}

              <Field>
                <FieldLabel>触发方式</FieldLabel>
                <ToggleGroup
                  variant="outline"
                  size="sm"
                  spacing={0}
                  aria-label="触发方式"
                  className="flex-wrap"
                  value={[edTriggerType]}
                  onValueChange={(nextValues) => {
                    const next = nextValues[0]
                    if (next === "cron" || next === "once" || next === "interval") {
                      setEdTriggerType(next)
                    }
                  }}
                >
                  <ToggleGroupItem value="cron" className="whitespace-nowrap text-xs text-muted-foreground aria-pressed:text-foreground">
                    Cron 周期
                  </ToggleGroupItem>
                  <ToggleGroupItem value="once" className="whitespace-nowrap text-xs text-muted-foreground aria-pressed:text-foreground">
                    一次性时间
                  </ToggleGroupItem>
                  <ToggleGroupItem value="interval" className="whitespace-nowrap text-xs text-muted-foreground aria-pressed:text-foreground">
                    固定间隔
                  </ToggleGroupItem>
                </ToggleGroup>
              </Field>

              <div className="grid gap-3 sm:grid-cols-2">
                {edTriggerType === "cron" ? (
                  <Field>
                    <FieldLabel htmlFor="sch-cron">Cron 表达式（Asia/Shanghai）</FieldLabel>
                    <Input
                      id="sch-cron"
                      value={edCron}
                      onChange={(e) => setEdCron(e.target.value)}
                      placeholder="0 9 * * *"
                      className="font-mono"
                      required
                    />
                    <FieldDescription>例如 `0 9 * * *` 表示每天 09:00。</FieldDescription>
                  </Field>
                ) : edTriggerType === "once" ? (
                  <Field>
                    <FieldLabel htmlFor="sch-once">计划执行时间</FieldLabel>
                    <Input
                      id="sch-once"
                      type="datetime-local"
                      value={edRunAtLocal}
                      onChange={(e) => setEdRunAtLocal(e.target.value)}
                      required
                    />
                  </Field>
                ) : (
                  <Field>
                    <FieldLabel htmlFor="sch-interval">间隔分钟数（≥ 5）</FieldLabel>
                    <Input
                      id="sch-interval"
                      type="number"
                      min={5}
                      max={10080}
                      value={edIntervalMinutes}
                      onChange={(e) => setEdIntervalMinutes(Number(e.target.value) || 30)}
                      required
                    />
                  </Field>
                )}

                {edMode !== "taskbot" && edMode !== "botgroup" && (
                  <Field>
                    <FieldLabel>执行模型</FieldLabel>
                    <div>
                      <ModelPickerPopover
                        catalog={catalog}
                        value={edModel}
                        onChange={setEdModel}
                      />
                    </div>
                  </Field>
                )}
              </div>

              {edMode === "development" && (
                <Field>
                  <FieldLabel>工作区目录</FieldLabel>
                  <WorkspacePathField
                    value={edWorkspace}
                    onChange={setEdWorkspace}
                    placeholder="选择需要巡检或研发的项目目录"
                  />
                </Field>
              )}

              {channels.filter((c) => c.enabled && c.recipientConfigured).length > 0 && (
                <Field>
                  <FieldLabel>通知渠道（可选）</FieldLabel>
                  <div className="flex flex-wrap gap-1.5">
                    {channels
                      .filter((c) => c.enabled && c.recipientConfigured)
                      .map((ch) => {
                        const selected = edChannelIds.includes(ch.id)
                        return (
                          <Button
                            key={ch.id}
                            type="button"
                            size="xs"
                            variant={selected ? "secondary" : "outline"}
                            onClick={() =>
                              setEdChannelIds((prev) =>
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
              <Field>
                <FieldLabel htmlFor="sch-prompt">执行指令</FieldLabel>
                <Textarea
                  id="sch-prompt"
                  rows={4}
                  value={edPrompt}
                  onChange={(e) => setEdPrompt(e.target.value)}
                  placeholder="写清需要助手检查的内容与输出格式"
                  required
                />
              </Field>
              </FieldGroup>
            </div>
            <DialogFooter className="shrink-0 border-t border-border/70 bg-background/95 px-5 py-3">
              <Button
                type="button"
                variant="outline"
                disabled={savingSchedule}
                onClick={() => setEditorMode(null)}
              >
                取消
              </Button>
              <Button type="submit" disabled={savingSchedule}>
                {savingSchedule && <Spinner data-icon="inline-start" />}
                {editorMode === "edit" ? "保存更改" : "创建任务"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* 执行记录详情抽屉 */}
      <Sheet
        open={runDetail.open}
        onOpenChange={(o) => setRunDetail((prev) => ({ ...prev, open: o }))}
      >
        <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl">
          <SheetHeader className="shrink-0 border-b border-border/70 px-5 pt-5 pb-3.5 pr-12">
            <SheetTitle>执行记录详情</SheetTitle>
            <SheetDescription>
              {runDetail.run
                ? `${formatDateTime(runDetail.run.createdAt || runDetail.run.plannedAt)} · ${runDetail.run.status}`
                : ""}
            </SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {runDetail.loading ? (
              <div className="flex items-center justify-center py-12">
                <Spinner />
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {runDetail.error && (
                  <div className="rounded-xl bg-destructive/12 p-3 text-xs text-destructive">
                    {runDetail.error}
                  </div>
                )}
                <pre className="rounded-xl bg-muted/40 p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap">
                  {runDetail.output || t("暂无输出内容")}
                </pre>
              </div>
            )}
          </div>
        </SheetContent>
      </Sheet>
      {/* 删除通知渠道 / 定时任务二次确认 */}
      <ConfirmAlertDialog
        open={Boolean(pendingDeleteChannel)}
        onOpenChange={(open) => !open && setPendingDeleteChannel(null)}
        title="删除通知渠道"
        description={
          pendingDeleteChannel
            ? `确定删除通知渠道「${pendingDeleteChannel.name}」吗？删除后将无法继续通过该渠道投递通知。`
            : ""
        }
        confirmLabel="确认删除"
        pending={Boolean(channelBusyId)}
        onConfirm={confirmDeleteChannel}
      />

      <ConfirmAlertDialog
        open={Boolean(pendingDeleteSchedule)}
        onOpenChange={(open) => !open && setPendingDeleteSchedule(null)}
        title="删除定时任务"
        description={
          pendingDeleteSchedule
            ? `确定删除定时任务「${pendingDeleteSchedule.name}」吗？此操作不可撤销。`
            : ""
        }
        confirmLabel="确认删除"
        pending={actionBusy}
        onConfirm={confirmDeleteSchedule}
      />
    </div>
  )
}
