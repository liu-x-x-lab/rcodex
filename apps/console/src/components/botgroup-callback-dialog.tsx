import * as React from "react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"
import { Field, FieldLabel } from "@/components/ui/field"
import { toast } from "@/components/ui/toast"
import { gatewayApi, type BotGroupBoardTask } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import { formatCallbackError } from "@/lib/taskbot-group-dispatch"
import { CallbackBadge } from "./group-callback-receipt"

type Target = { task: BotGroupBoardTask; messageSeq?: number; content?: string }
const CallbackContext = React.createContext<{
  open: (target: Target) => void
  jump: (id: string) => void
} | null>(null)

// 弹窗独立于虚拟消息行和看板浮层，刷新或滚动卸载行时保留编辑内容。
export function CallbackProvider({
  children,
  jump,
}: React.PropsWithChildren<{ jump: (id: string) => void }>) {
  const [target, open] = React.useState<Target | null>(null)
  const value = React.useMemo(() => ({ open, jump }), [jump])
  return (
    <CallbackContext.Provider value={value}>
      {children}
      {target && (
        <BotGroupCallbackDialog {...target} close={() => open(null)} />
      )}
    </CallbackContext.Provider>
  )
}

export function CallbackActions(props: Target & { root?: boolean }) {
  const context = React.useContext(CallbackContext)
  const { t } = useI18n()
  const { task, messageSeq } = props
  const source = task.dispatchedFrom
  if (!source?.sourceBotId || !context) return null
  const state = task.callbackState
  // 投递根消息重试必须指向失败的群回复，不能把投递原文当结果发送。
  const seq = props.root ? (state?.lastFinalSeq ?? 0) : messageSeq ?? task.latestSeq
  const same = state?.lastFinalSeq === seq
  const canSend =
    seq > task.rootSeq && task.steps.some((step) => step.seq === seq)
  const failed = state?.status === "failed" && same
  const delivered =
    (state?.status === "delivered" && same) ||
    state?.deliveredKeys?.includes(`${source.dispatchId}:${seq}`)
  const sourceId = source.sourceBotId
  const badge = (
    <CallbackBadge
      status={
        delivered
          ? "delivered"
          : (state?.status ?? (source.autoCallback ? "pending" : undefined))
      }
      mode={same ? state?.mode : undefined}
      name={source.sourceBotName}
      error={state?.error}
      at={same ? state?.deliveredAt : undefined}
    />
  )
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      {(!messageSeq || same || delivered) &&
        (state || source.autoCallback ? (
          <button
            type="button"
            className="max-w-full rounded-full hover:underline"
            onClick={() => context.jump(sourceId)}
          >
            {badge}
          </button>
        ) : (
          badge
        ))}
      {canSend && !delivered && (!props.root || failed) && (
        <Button
          variant="ghost"
          size="xs"
          className={failed ? "max-w-full text-destructive-foreground hover:bg-destructive-soft" : "max-w-full"}
          onClick={() => context.open(props.root ? { task, messageSeq: seq } : props)}
        >
          <span className="truncate">
            {failed ? t("重试回传") : t("回传给") + " " + source.sourceBotName}
          </span>
        </Button>
      )}
    </div>
  )
}

export function BotGroupCallbackDialog({
  task,
  messageSeq,
  content,
  close,
}: Target & { close: () => void }) {
  const { t } = useI18n()
  const id = React.useId()
  const initial = (content ?? task.summary ?? "")
    .slice(0, 4000)
    .replace(/[\uD800-\uDBFF]$/, "")
  const [summary, setSummary] = React.useState(initial)
  const [wake, setWake] = React.useState(true)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState("")
  const lock = React.useRef(false)
  const state = task.callbackState
  const force =
    state?.status === "failed" &&
    (messageSeq ?? task.latestSeq) === state.lastFinalSeq
  function dismiss() {
    if (lock.current) return
    if (summary !== initial && !window.confirm(t("放弃已编辑的摘要？"))) return
    close()
  }
  async function submit() {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError("")
    try {
      const result = await gatewayApi.callbackBotGroupTaskToSource(
        task.groupId,
        {
          taskId: task.id,
          // 看板按任务汇总各分支并判断中断状态，只有群消息入口指定单条回复。
          ...(messageSeq !== undefined ? { messageSeq } : {}),
          wakeSourceBot: wake,
          force,
          // 看板摘要是截短预览，未编辑时使用服务端原文。
          summary:
            summary === initial ? undefined : summary.trim() || undefined,
        }
      )
      toast.add({
        type: "success",
        title: result.idempotent ? t("已回传，无需重复发送") : t("已回传结果"),
      })
      close()
    } catch (err) {
      setError(t(formatCallbackError(err)))
      lock.current = false
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) dismiss()
      }}
    >
      <DialogContent
        showCloseButton={!busy}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-md"
      >
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">
            {t("回传给")}{" "}
            {task.dispatchedFrom?.sourceBotName}
          </DialogTitle>
        </DialogHeader>
        {error && (
          <div
            role="alert"
            className="rounded-md bg-destructive-soft p-2 text-sm text-destructive-foreground"
          >
            {error}
          </div>
        )}
        <Field>
          <FieldLabel htmlFor={id}>
            {t("回传摘要")}{" "}
            <span className="text-muted-foreground tabular-nums">
              {summary.length}/4000
            </span>
          </FieldLabel>
          <Textarea
            id={id}
            disabled={busy}
            maxLength={4000}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            className="min-h-32"
            placeholder={t("默认使用群回复原文")}
          />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={wake} disabled={busy} onCheckedChange={setWake} />
          {t("同时唤醒智能体继续")}
        </label>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={dismiss}>
            {t("取消")}
          </Button>
          <Button
            disabled={busy || (!!initial && !summary.trim())}
            onClick={submit}
          >
            {busy ? t("回传中…") : t("确认回传")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
