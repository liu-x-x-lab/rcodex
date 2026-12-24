import { copyTextToClipboard } from "@/lib/clipboard-files"
import { ItemGroup, ItemSeparator } from "@/components/ui/item"
import { Empty } from "@/components/ui/empty"
import * as React from "react"
import {
  CheckCircle2Icon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  KeyRoundIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SaveIcon,
  SendIcon,
  Trash2Icon,
  WebhookIcon,
  XCircleIcon,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import {
  TASKBOT_WEBHOOK_EVENTS,
  gatewayApi,
  type TaskBot,
  type TaskBotTask,
  type TaskBotTaskDetail,
  type TaskBotWebhookDeliveryRecord,
  type TaskBotWebhookEventType,
} from "@/lib/gateway-api"
import {
  TASKBOT_WEBHOOK_EVENT_META,
  buildHookCurlSample,
  buildHookEndpointUrl,
  buildWebhookUpdatePatch,
  canReplayTaskWebhook,
  formatTaskStatusLabel,
  normalizeTaskBotWebhookEvents,
} from "@/lib/taskbot-webhook-helpers"
import { cn } from "@/lib/utils"

function formatDeliveryMeta(delivery: TaskBotWebhookDeliveryRecord): string {
  const parts: string[] = []
  if (typeof delivery.statusCode === "number" && delivery.statusCode > 0) {
    parts.push(`HTTP ${delivery.statusCode}`)
  }
  parts.push(`${delivery.durationMs} ms`)
  if (delivery.attempts > 1) {
    parts.push(`${delivery.attempts} 次尝试`)
  }
  return parts.join(" · ")
}

/**
 * 智能体「开放 Hook 与 Webhook」独立配置与重放面板：
 * - 入站 Hook：端点展示/复制、Token 轮换（新 Token 仅一次性展示，切 Bot 自动清空）与 cURL 示例；
 * - 出站 Webhook：启用开关、回调地址、HMAC 密钥管理、订阅事件多选、保存及实时测试回调；
 * - 任务回调重放：展示近期任务及回调投递状态，支持按任务重放 Webhook。
 */
export function TaskBotWebhookPanel({
  bot,
  onBotUpdated,
}: {
  bot: TaskBot
  onBotUpdated: (updated: TaskBot) => Promise<void> | void
}) {
  const [open, setOpen] = React.useState(false)

  // 入站 Hook 一次性 Token（切换 Bot 时强制清除）
  const [freshHookToken, setFreshHookToken] = React.useState("")
  const [rotateConfirmOpen, setRotateConfirmOpen] = React.useState(false)
  const [rotatingToken, setRotatingToken] = React.useState(false)
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null)
  const [curlOpen, setCurlOpen] = React.useState(false)

  // 出站 Webhook 编辑态
  const [webhookEnabled, setWebhookEnabled] = React.useState(() => Boolean(bot.webhook?.enabled))
  const [webhookUrl, setWebhookUrl] = React.useState(() => bot.webhook?.url ?? "")
  const [webhookEvents, setWebhookEvents] = React.useState<TaskBotWebhookEventType[]>(() =>
    normalizeTaskBotWebhookEvents(bot.webhook?.events)
  )
  const [secretDraft, setSecretDraft] = React.useState("")
  const [clearExistingSecret, setClearExistingSecret] = React.useState(false)
  const [savingWebhook, setSavingWebhook] = React.useState(false)
  const [testingWebhook, setTestingWebhook] = React.useState(false)
  const [testResult, setTestResult] = React.useState<TaskBotWebhookDeliveryRecord | null>(null)

  // 近期任务与重放态
  const [tasks, setTasks] = React.useState<TaskBotTask[]>([])
  const [loadingTasks, setLoadingTasks] = React.useState(false)
  const [expandedTaskId, setExpandedTaskId] = React.useState<string | null>(null)
  const [taskDetailsById, setTaskDetailsById] = React.useState<Record<string, TaskBotTaskDetail>>({})
  const [loadingTaskDetailId, setLoadingTaskDetailId] = React.useState<string | null>(null)
  const [replayingTaskId, setReplayingTaskId] = React.useState<string | null>(null)
  const [replayResultByTaskId, setReplayResultByTaskId] = React.useState<
    Record<string, TaskBotWebhookDeliveryRecord>
  >({})

  const prevBotIdRef = React.useRef(bot.id)
  const mountedRef = React.useRef(true)
  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // 切换 Bot 时彻底清空敏感一次性 Token 与上个 Bot 的测试/任务状态
  React.useEffect(() => {
    const botChanged = prevBotIdRef.current !== bot.id
    prevBotIdRef.current = bot.id

    setWebhookEnabled(Boolean(bot.webhook?.enabled))
    setWebhookUrl(bot.webhook?.url ?? "")
    setWebhookEvents(normalizeTaskBotWebhookEvents(bot.webhook?.events))

    if (botChanged) {
      setFreshHookToken("")
      setRotateConfirmOpen(false)
      setSecretDraft("")
      setClearExistingSecret(false)
      setTestResult(null)
      setCurlOpen(false)
      setTasks([])
      setExpandedTaskId(null)
      setTaskDetailsById({})
      setReplayResultByTaskId({})
    }
  }, [bot.id, bot.webhook?.enabled, bot.webhook?.url, bot.webhook?.events])

  const loadRecentTasks = React.useCallback(async () => {
    setLoadingTasks(true)
    try {
      const resp = await gatewayApi.listTaskBotTasks(bot.id, { limit: 8 })
      if (mountedRef.current) {
        setTasks(Array.isArray(resp.items) ? resp.items : [])
      }
    } catch {
      // 保持面板可用，不打断配置编辑
    } finally {
      if (mountedRef.current) {
        setLoadingTasks(false)
      }
    }
  }, [bot.id])

  React.useEffect(() => {
    if (open) {
      void loadRecentTasks()
    }
  }, [open, loadRecentTasks])

  async function copyText(key: string, text: string) {
    if (!text) return
    try {
      await copyTextToClipboard(text)
      setCopiedKey(key)
      toast.add({ title: "已复制", type: "success" })
      window.setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr))
      }, 1800)
    } catch {
      toast.add({ title: "复制失败，请手动选中复制", type: "error" })
    }
  }

  async function handleConfirmRotateToken() {
    if (rotatingToken) return
    setRotatingToken(true)
    try {
      const resp = await gatewayApi.rotateTaskBotHookToken(bot.id)
      setFreshHookToken(resp.hookToken || "")
      setRotateConfirmOpen(false)
      toast.add({ title: "已生成新 Hook Token", type: "success" })
      if (resp.bot) {
        await onBotUpdated(resp.bot)
      }
    } catch (err) {
      toast.add({
        title: "轮换 Hook Token 失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setRotatingToken(false)
    }
  }

  function handleToggleEvent(evt: TaskBotWebhookEventType) {
    setWebhookEvents((prev) =>
      prev.includes(evt) ? prev.filter((item) => item !== evt) : [...prev, evt]
    )
  }

  async function handleSaveWebhook() {
    if (savingWebhook) return
    const check = buildWebhookUpdatePatch({
      enabled: webhookEnabled,
      url: webhookUrl,
      events: webhookEvents,
      secretDraft,
      clearExistingSecret,
    })
    if (!check.ok) {
      toast.add({ title: check.message, type: "error" })
      return
    }

    setSavingWebhook(true)
    try {
      const resp = await gatewayApi.updateTaskBot(bot.id, check.patch)
      setSecretDraft("")
      setClearExistingSecret(false)
      toast.add({ title: "Webhook 配置已保存", type: "success" })
      if (resp.bot) {
        await onBotUpdated(resp.bot)
      }
    } catch (err) {
      toast.add({
        title: "保存 Webhook 失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setSavingWebhook(false)
    }
  }

  async function handleTestWebhook() {
    if (testingWebhook) return
    const targetUrl = webhookUrl.trim()
    setTestingWebhook(true)
    try {
      const resp = await gatewayApi.testTaskBotWebhook(bot.id, targetUrl || undefined)
      setTestResult(resp.delivery)
      toast.add({
        title: resp.ok ? "测试回调发送成功" : "测试回调未成功",
        description: formatDeliveryMeta(resp.delivery),
        type: resp.ok ? "success" : "error",
      })
    } catch (err) {
      setTestResult(null)
      toast.add({
        title: "测试回调失败",
        description: err instanceof Error ? err.message : "请先填写有效的回调地址",
        type: "error",
      })
    } finally {
      setTestingWebhook(false)
    }
  }

  async function loadTaskDetail(taskId: string) {
    setLoadingTaskDetailId(taskId)
    try {
      const resp = await gatewayApi.getTaskBotTaskDetail(bot.id, taskId)
      if (resp.task && mountedRef.current) {
        setTaskDetailsById((prev) => ({ ...prev, [taskId]: resp.task }))
      }
    } catch {
      toast.add({ title: "加载任务回调详情失败", type: "error" })
    } finally {
      if (mountedRef.current) {
        setLoadingTaskDetailId((curr) => (curr === taskId ? null : curr))
      }
    }
  }

  async function handleToggleTaskDetail(taskId: string) {
    if (expandedTaskId === taskId) {
      setExpandedTaskId(null)
      return
    }
    setExpandedTaskId(taskId)
    if (!taskDetailsById[taskId]) {
      await loadTaskDetail(taskId)
    }
  }

  async function handleReplayTask(taskId: string) {
    if (replayingTaskId) return
    setReplayingTaskId(taskId)
    try {
      const resp = await gatewayApi.replayTaskBotWebhook(bot.id, taskId)
      setReplayResultByTaskId((prev) => ({ ...prev, [taskId]: resp.delivery }))
      toast.add({
        title: resp.ok ? "Webhook 已重放" : "Webhook 重放失败",
        description: resp.delivery.errorMessage || formatDeliveryMeta(resp.delivery),
        type: resp.ok ? "success" : "error",
      })
      if (expandedTaskId === taskId || taskDetailsById[taskId]) {
        await loadTaskDetail(taskId)
      }
    } catch (err) {
      toast.add({
        title: "重放 Webhook 失败",
        description: err instanceof Error ? err.message : "请确认任务或智能体已配置回调地址",
        type: "error",
      })
    } finally {
      if (mountedRef.current) {
        setReplayingTaskId((curr) => (curr === taskId ? null : curr))
      }
    }
  }

  const hookEndpointUrl = buildHookEndpointUrl(bot.id)
  const curlSample = buildHookCurlSample(bot.id)
  const isWebhookDirty =
    webhookEnabled !== Boolean(bot.webhook?.enabled) ||
    webhookUrl.trim() !== (bot.webhook?.url ?? "").trim() ||
    JSON.stringify(normalizeTaskBotWebhookEvents(webhookEvents)) !==
      JSON.stringify(normalizeTaskBotWebhookEvents(bot.webhook?.events)) ||
    secretDraft.trim().length > 0 ||
    clearExistingSecret

  const summaryStatus = bot.webhook?.enabled && bot.webhook?.url ? "Webhook 已启用" : "Webhook 未启用"
  const tokenSummary = bot.hasHookToken ? "Token 已签发" : "Token 未签发"
  const tokenPrefix = bot.hasHookToken ? bot.hookTokenPrefix : undefined

  return (
    <section
      data-testid="taskbot-webhook-panel"
      className="overflow-hidden tonal-form rounded-xl tonal-surface"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors hover:bg-muted/40"
      >
        <div className="flex min-w-0 items-center gap-3">
          <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted/45 text-foreground">
            <WebhookIcon className="size-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-foreground">开放 Hook 与 Webhook</span>
              {bot.webhook?.enabled && bot.webhook?.url && (
                <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
                  已启用
                </Badge>
              )}
            </div>
            <div className="truncate text-xs text-muted-foreground">
              <span>{tokenSummary}</span>
              {tokenPrefix && <span className="font-mono"> ({tokenPrefix})</span>}
              <span> · </span>
              <span>{summaryStatus}</span>
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          <span>{open ? "收起" : "展开配置"}</span>
          <ChevronDownIcon
            className={cn("size-4 transition-transform duration-200", open && "rotate-180")}
          />
        </div>
      </button>

      {open && (
        <div className="flex flex-col gap-5 border-t border-border p-5">
          {/* 1. 入站开放 Hook */}
          <div className="flex flex-col gap-3 rounded-xl bg-muted/35 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRoundIcon className="size-4 text-muted-foreground" />
                <span className="text-xs font-semibold text-foreground">入站开放 Hook</span>
              </div>
              <Button
                type="button"
                size="xs"
                variant="secondary"
                disabled={rotatingToken}
                onClick={() => setRotateConfirmOpen((prev) => !prev)}
              >
                <RefreshCwIcon data-icon="inline-start" className="size-3" />
                轮换 Token
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span>
                智能体 ID：<code className="font-mono text-foreground">{bot.id}</code>
              </span>
              <span>
                Token：
                {bot.hasHookToken ? (
                  <code className="font-mono text-foreground">
                    {bot.hookTokenPrefix || "tbk_***"}
                  </code>
                ) : (
                  "未签发"
                )}
              </span>
            </div>

            {rotateConfirmOpen && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-warning/10 px-3 py-2 text-xs">
                <span className="text-foreground">轮换后旧 Token 将立即失效，确认继续？</span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={rotatingToken}
                    onClick={() => setRotateConfirmOpen(false)}
                  >
                    取消
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    disabled={rotatingToken}
                    onClick={() => void handleConfirmRotateToken()}
                  >
                    {rotatingToken && <Spinner className="size-3" />}
                    确认轮换
                  </Button>
                </div>
              </div>
            )}

            {freshHookToken && (
              <div
                data-testid="taskbot-fresh-hook-token"
                className="flex flex-col gap-2 rounded-lg bg-warning/10 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-foreground">
                    新 Hook Token（仅本次展示）
                  </span>
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    onClick={() => void copyText("freshToken", freshHookToken)}
                  >
                    {copiedKey === "freshToken" ? (
                      <CheckIcon data-icon="inline-start" className="size-3" />
                    ) : (
                      <CopyIcon data-icon="inline-start" className="size-3" />
                    )}
                    复制 Token
                  </Button>
                </div>
                <pre className="overflow-x-auto rounded bg-muted px-2.5 py-1.5 font-mono text-[11px] break-all text-foreground">
                  {freshHookToken}
                </pre>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 rounded-lg bg-muted px-3 py-2">
              <code className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">
                {hookEndpointUrl}
              </code>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => void copyText("endpoint", hookEndpointUrl)}
                >
                  {copiedKey === "endpoint" ? (
                    <CheckIcon data-icon="inline-start" className="size-3" />
                  ) : (
                    <CopyIcon data-icon="inline-start" className="size-3" />
                  )}
                  复制地址
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => setCurlOpen((prev) => !prev)}
                >
                  {curlOpen ? "收起示例" : "cURL 示例"}
                </Button>
              </div>
            </div>

            {curlOpen && (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-end">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => void copyText("curl", curlSample)}
                  >
                    {copiedKey === "curl" ? (
                      <CheckIcon data-icon="inline-start" className="size-3" />
                    ) : (
                      <CopyIcon data-icon="inline-start" className="size-3" />
                    )}
                    复制示例
                  </Button>
                </div>
                <pre className="overflow-x-auto rounded-lg bg-muted p-3 font-mono text-[11px] leading-relaxed text-foreground">
                  {curlSample}
                </pre>
              </div>
            )}
          </div>

          {/* 2. 出站 Webhook 配置与测试 */}
          <div className="flex flex-col gap-3.5 rounded-xl bg-muted/35 p-4">
            <div className="flex items-center justify-between gap-3">
              <label
                htmlFor="taskbot-webhook-enabled"
                className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-foreground"
              >
                <span>出站 Webhook</span>
              </label>
              <Switch
                id="taskbot-webhook-enabled"
                checked={webhookEnabled}
                onCheckedChange={setWebhookEnabled}
              />
            </div>

            <Field className="gap-1.5">
              <FieldLabel htmlFor="taskbot-webhook-url" className="text-xs">
                回调地址
              </FieldLabel>
              <Input
                id="taskbot-webhook-url"
                type="url"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://your-service/hooks/rcodex"
                className="h-8 bg-background font-mono text-xs"
              />
            </Field>

            <Field className="gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <FieldLabel htmlFor="taskbot-webhook-secret" className="text-xs">
                  HMAC 密钥
                </FieldLabel>
                <div className="flex items-center gap-1.5">
                  <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                    {clearExistingSecret
                      ? "保存后清空"
                      : bot.hasWebhookSecret
                        ? "已配置"
                        : "未配置"}
                  </Badge>
                  {bot.hasWebhookSecret && (
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      className="h-5 px-1.5 text-[11px] text-muted-foreground hover:text-destructive"
                      onClick={() => {
                        setSecretDraft("")
                        setClearExistingSecret((prev) => !prev)
                      }}
                    >
                      <Trash2Icon className="size-3" />
                      {clearExistingSecret ? "取消清空" : "清空密钥"}
                    </Button>
                  )}
                </div>
              </div>
              <Input
                id="taskbot-webhook-secret"
                type="password"
                value={secretDraft}
                disabled={clearExistingSecret}
                onChange={(e) => {
                  setSecretDraft(e.target.value)
                  if (clearExistingSecret) setClearExistingSecret(false)
                }}
                placeholder={bot.hasWebhookSecret ? "留空保留原密钥" : "可选 HMAC-SHA256 密钥"}
                className="h-8 bg-background font-mono text-xs"
              />
            </Field>

            <Field className="gap-1.5">
              <FieldLabel className="text-xs">订阅事件</FieldLabel>
              <div className="flex flex-wrap gap-1.5">
                {TASKBOT_WEBHOOK_EVENTS.map((evt) => {
                  const selected = webhookEvents.includes(evt)
                  return (
                    <button
                      key={evt}
                      type="button"
                      data-testid={`taskbot-webhook-event-${evt}`}
                      aria-pressed={selected}
                      onClick={() => handleToggleEvent(evt)}
                      title={evt}
                      className={cn(
                        "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition-colors",
                        selected
                          ? "bg-primary/10 font-medium text-primary"
                          : "bg-muted text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                      )}
                    >
                      {selected && <CheckIcon className="size-3" />}
                      <span>{TASKBOT_WEBHOOK_EVENT_META[evt].label}</span>
                    </button>
                  )
                })}
              </div>
            </Field>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  data-testid="taskbot-webhook-save-btn"
                  disabled={savingWebhook || !isWebhookDirty}
                  onClick={() => void handleSaveWebhook()}
                >
                  {savingWebhook ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <SaveIcon data-icon="inline-start" />
                  )}
                  保存 Webhook
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  data-testid="taskbot-webhook-test-btn"
                  disabled={testingWebhook}
                  onClick={() => void handleTestWebhook()}
                >
                  {testingWebhook ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <SendIcon data-icon="inline-start" />
                  )}
                  测试回调
                </Button>
              </div>
            </div>

            {testResult && (
              <div
                data-testid="taskbot-webhook-test-result"
                className={cn(
                  "flex flex-col gap-1 rounded-lg px-3 py-2 text-xs",
                  testResult.ok
                    ? "bg-success-soft text-foreground"
                    : "bg-destructive-soft text-foreground"
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    {testResult.ok ? (
                      <CheckCircle2Icon className="size-3.5 text-success" />
                    ) : (
                      <XCircleIcon className="size-3.5 text-destructive" />
                    )}
                    {testResult.ok ? "测试回调成功" : "测试回调失败"}
                  </span>
                  <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    {formatDeliveryMeta(testResult)}
                  </span>
                </div>
                {testResult.errorMessage && (
                  <p className="text-[11px] text-destructive">{testResult.errorMessage}</p>
                )}
              </div>
            )}
          </div>

          {/* 3. 任务回调重放 */}
          <div className="flex flex-col gap-2.5 rounded-xl bg-muted/35 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground">任务回调重放</span>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={loadingTasks}
                onClick={() => void loadRecentTasks()}
              >
                <RefreshCwIcon
                  data-icon="inline-start"
                  className={cn("size-3", loadingTasks && "animate-spin")}
                />
                刷新任务
              </Button>
            </div>

            {loadingTasks && tasks.length === 0 ? (
              <div className="flex items-center gap-2 py-3 text-xs text-muted-foreground">
                <Spinner className="size-3.5" />
                <span>加载近期任务…</span>
              </div>
            ) : tasks.length === 0 ? (
              <Empty className="border-0 py-3 text-xs text-muted-foreground">暂无任务记录</Empty>
            ) : (
              <ItemGroup className="gap-0">
                {tasks.map((task, index) => {

                  const detail = taskDetailsById[task.id]
                  const mergedTask = detail ?? task
                  const replayable = canReplayTaskWebhook(bot, mergedTask)
                  const replayResult = replayResultByTaskId[task.id]
                  const isExpanded = expandedTaskId === task.id
                  const isLoadingDetail = loadingTaskDetailId === task.id

                  return (
                    <React.Fragment key={task.id}>
                      {index > 0 && <ItemSeparator className="mx-3 my-0 bg-border/45 data-horizontal:w-auto" />}
                      <div role="listitem" className="flex flex-col gap-1.5 px-3 py-2">

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <span className="truncate text-xs font-medium text-foreground">
                            {task.title || task.id}
                          </span>
                          <Badge variant="outline" className="h-4 shrink-0 px-1.5 text-[10px]">
                            {formatTaskStatusLabel(task.status)}
                          </Badge>
                          {task.trigger === "hook" && (
                            <Badge variant="secondary" className="h-4 shrink-0 px-1.5 text-[10px]">
                              Hook
                            </Badge>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            onClick={() => void handleToggleTaskDetail(task.id)}
                          >
                            {isExpanded ? "收起详情" : "回调记录"}
                          </Button>
                          {replayable && (
                            <Button
                              type="button"
                              size="xs"
                              variant="secondary"
                              data-testid={`taskbot-replay-webhook-${task.id}`}
                              disabled={replayingTaskId === task.id}
                              onClick={() => void handleReplayTask(task.id)}
                            >
                              {replayingTaskId === task.id ? (
                                <Spinner data-icon="inline-start" className="size-3" />
                              ) : (
                                <RotateCcwIcon data-icon="inline-start" className="size-3" />
                              )}
                              重放 Webhook
                            </Button>
                          )}
                        </div>
                      </div>

                      {replayResult && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-muted/50 px-2 py-1 text-[11px]">
                          <span className={replayResult.ok ? "text-foreground" : "text-destructive"}>
                            {replayResult.ok ? "最近重放成功" : `重放失败：${replayResult.errorMessage || "请求异常"}`}
                          </span>
                          <span className="font-mono text-muted-foreground tabular-nums">
                            {formatDeliveryMeta(replayResult)}
                          </span>
                        </div>
                      )}

                      {isExpanded && (
                        <div className="flex flex-col gap-1 border-t border-border/60 pt-1.5 text-[11px] text-muted-foreground">
                          {isLoadingDetail ? (
                            <div className="flex items-center gap-1.5 py-1">
                              <Spinner className="size-3" />
                              <span>加载回调记录…</span>
                            </div>
                          ) : (
                            <>
                              {detail?.callbackUrl && (
                                <div className="truncate font-mono">
                                  callbackUrl: {detail.callbackUrl}
                                </div>
                              )}
                              {detail?.hookDeliveries && detail.hookDeliveries.length > 0 ? (
                                detail.hookDeliveries.slice(-3).reverse().map((rec) => (
                                  <div
                                    key={rec.deliveryId}
                                    className="flex flex-wrap items-center justify-between gap-2"
                                  >
                                    <span className="font-mono">
                                      {rec.event} · {rec.ok ? "OK" : rec.errorMessage || "FAIL"}
                                    </span>
                                    <span className="font-mono tabular-nums">
                                      {formatDeliveryMeta(rec)}
                                    </span>
                                  </div>
                                ))
                              ) : (
                                <span>暂无投递记录</span>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                    </React.Fragment>
                  )
                })}
              </ItemGroup>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
