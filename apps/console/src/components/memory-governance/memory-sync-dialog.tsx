import * as React from "react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Progress } from "@/components/ui/progress"
import { Spinner } from "@/components/ui/spinner"
import { memoryV2Api, type LocalToOvPreviewResponse } from "@/lib/memory-api"

type Action = "enable" | "disable" | "import"

export function MemorySyncDialog({
  action,
  onClose,
  onSwitch,
}: {
  action: Action
  onClose: () => void
  onSwitch?: () => Promise<boolean>
}) {
  const [step, setStep] = React.useState(action)
  const [preview, setPreview] = React.useState<LocalToOvPreviewResponse>()
  const [include, setInclude] = React.useState(true)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState("")
  const [revision, refresh] = React.useReducer((n) => n + 1, 0)
  const job = preview?.activeJob
  const running = job?.status === "running"
  const pending = preview?.pendingCount ?? 0

  // 只在弹窗内串行轮询，写操作期间中断旧预览，避免取消后进度回跳。
  React.useEffect(() => {
    if (step === "disable" || busy) return
    const controller = new AbortController()
    const { signal } = controller
    let timer: number | undefined
    async function load() {
      try {
        const next = await memoryV2Api.previewLocalToOvSync(signal)
        if (signal.aborted) return
        setPreview(next)
        if (step === "import" && next.activeJob?.status === "running") timer = window.setTimeout(load, 1500)
      } catch {
        if (!signal.aborted) setError("无法获取导入状态，请重试。")
      }
    }
    void load()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [step, busy, revision])

  async function submit(operation: "confirm" | "retry" | "cancel") {
    if (busy) return
    setBusy(true)
    setError("")
    try {
      if (step !== "import") {
        if (!(await onSwitch?.())) return
        if (step === "disable" || !include || !pending) return onClose()
        setStep("import")
      }
      const result =
        operation === "cancel"
          ? await memoryV2Api.cancelLocalToOvSync()
          : await memoryV2Api.startLocalToOvSync({ retryFailedOnly: operation === "retry" })
      setPreview((prev) => prev && { ...prev, activeJob: result.job })
    } catch {
      setError(
        operation === "cancel"
          ? "取消失败，请检查导入状态。"
          : "导入未能启动，请检查 OpenViking 连接后重试。",
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>
            {step === "enable"
              ? "切换至 OpenViking？"
              : step === "disable"
                ? "切回本地记忆？"
                : "导入本地记忆至 OpenViking"}
          </DialogTitle>
          <DialogDescription>
            {step === "disable"
              ? "OpenViking 历史记忆不会自动迁回本地，置顶规则继续生效。"
              : step === "enable"
                ? "开启后由 OpenViking 管理记忆，本地整理将暂停。置顶规则继续生效。"
                : "仅导入有效记忆，跳过未变化的内容，保留本地原件。"}
          </DialogDescription>
        </DialogHeader>
        {step !== "disable" && !preview && !error && <Spinner />}
        {step === "enable" && pending > 0 && (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={include} disabled={busy} onCheckedChange={(v) => setInclude(Boolean(v))} />
            <span>同时将本地 {pending} 条有效记忆同步至 OpenViking</span>
          </label>
        )}
        {step === "import" && preview && (
          <div className="grid gap-3 text-sm" aria-live="polite">
            <span>
              待导入 {pending} · 已同步 {preview.alreadySyncedCount}
            </span>
            {job && (
              <>
                <strong>
                  {
                    { running: "正在导入", completed: "导入结束", failed: "导入失败", cancelled: "已取消" }[
                      job.status
                    ]
                  }
                </strong>
                <Progress
                  aria-label="导入进度"
                  value={
                    job.total ? Math.min(100, (100 * (job.synced + job.skipped + job.failed)) / job.total) : 0
                  }
                />
                <span>
                  成功 {job.synced} · 跳过 {job.skipped} · 失败 {job.failed}
                </span>
                {job.failedItems.length > 0 && (
                  <ul className="max-h-40 overflow-auto text-destructive">
                    {job.failedItems.map((item) => (
                      <li key={item.uri} className="break-words" data-i18n-ignore="true">
                        {item.title}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        )}
        {error && (
          <div role="alert" className="text-sm text-destructive">
            {error}
            <Button
              variant="link"
              disabled={busy}
              onClick={() => {
                setError("")
                refresh()
              }}
            >
              刷新状态
            </Button>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {step === "import" ? "关闭" : "取消"}
          </Button>
          {step !== "import" ? (
            <Button
              disabled={busy || (step === "enable" && !preview && !error)}
              onClick={() => void submit("confirm")}
            >
              {step === "enable" && !preview ? "仅开启，不导入" : "确认切换"}
            </Button>
          ) : running ? (
            <Button disabled={busy} onClick={() => void submit("cancel")}>
              取消导入
            </Button>
          ) : (
            <>
              {job && job.failed > 0 && (
                <Button disabled={busy} variant="outline" onClick={() => void submit("retry")}>
                  重试失败项
                </Button>
              )}
              <Button disabled={busy || !pending} onClick={() => void submit("confirm")}>
                开始导入
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
