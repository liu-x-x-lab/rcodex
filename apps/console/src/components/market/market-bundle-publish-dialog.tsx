import { Spinner } from "../ui/spinner"
import { useEffect, useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "../ui/dialog"
import { Button } from "../ui/button"
import { Alert, AlertAction } from "../ui/alert"
import { Skeleton } from "../ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group"
import { Input } from "../ui/input"
import { Textarea } from "../ui/textarea"
import { toast } from "../ui/toast"
import {
  call,
  publishable,
  type Kind,
  type Scan,
  type Mine,
  type Item,
} from "./bundle"
import { failure, ReportView, useCopy } from "./report"
export function MarketBundlePublishDialog({
  kind,
  localId,
  mine,
  close,
}: {
  kind: Kind
  localId: string
  mine?: Mine
  close: (done: boolean) => void
}) {
  const t = useCopy(),
    old = mine?.items.find((a) => a.sourceLocalId === localId)
  const [mode, setMode] = useState("anonymous"),
    [name, setName] = useState(""),
    [notes, setNotes] = useState(""),
    [scan, setScan] = useState<Scan>(),
    [error, setError] = useState<unknown>(),
    [retry, setRetry] = useState(0),
    [busy, setBusy] = useState(false)
  const ok = publishable(kind, scan)
  useEffect(() => {
    const c = new AbortController()
    call<Scan>(kind, "preflight", { localId, redact: true }, c.signal).then(
      (v) => {
        if (!c.signal.aborted) setScan(v)
      },
      (e) => {
        if (!c.signal.aborted) setError(e)
      }
    )
    return () => c.abort()
  }, [kind, localId, retry])
  async function submit() {
    if (!ok || !scan || busy) return
    setBusy(true)
    setError(undefined)
    try {
      const { asset } = await call<{ asset: Item }>(kind, "publish", {
        localId,
        redact: true,
        bundleSha256: scan.bundleSha256,
        authorMode: mode,
        authorName: mode === "custom" ? name.trim() : undefined,
        changelog: notes.trim(),
        category: old?.category,
        tags: old?.tags,
      })
      toast.add({
        type: "success",
        title:
          asset.reviewStatus === "approved" ? t("已上架") : t("已提交审核"),
      })
      close(true)
    } catch (e) {
      setError(e)
      if ([400, 409, 413].includes((e as { status: number }).status))
        setScan(undefined)
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close(false)
      }}
    >
      <DialogContent className="flex max-h-[88dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="px-5 pt-5 pb-3">
          <DialogTitle className="pr-6 break-all">
            {t("推送到社区")} · {localId}
          </DialogTitle>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-5 py-3 text-sm [overflow-wrap:anywhere] [&>*]:shrink-0">
          {old?.reviewReason && (
            <Alert variant="destructive">{old.reviewReason}</Alert>
          )}
          {!scan &&
            !error &&
            [1, 2, 3].map((i) => <Skeleton key={i} className="h-16" />)}
          {!!error || (scan && !ok) ? (
            <Alert variant="destructive">
              {error
                ? failure(error, t)
                : t("请清理未脱敏内容或检查打包文件后再提交")}
              <AlertAction>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    setScan(undefined)
                    setError(undefined)
                    setRetry((n) => n + 1)
                  }}
                >
                  {t("重新体检")}
                </Button>
              </AlertAction>
            </Alert>
          ) : null}
          {scan && (
            <>
              {kind === "plugin" && (
                <div className="rounded-lg bg-success-soft p-3 text-xs text-success-foreground">
                  {t("打包已排除本地依赖、版本历史与私密配置")}
                </div>
              )}
              <ReportView data={scan} />
            </>
          )}
          {old && (
            <span className="text-xs tabular-nums">
              v{old.version + 1} · {t("保留安装记录")} {old.installCount}
            </span>
          )}
          <ToggleGroup
            disabled={busy}
            value={[mode]}
            onValueChange={(v) => {
              if (v[0]) setMode(v[0])
            }}
            size="sm"
            className="flex-wrap rounded-lg bg-muted p-0.5"
          >
            {mine?.defaultAuthorPreview && (
              <ToggleGroupItem value="auto">
                {t("公开昵称")} · {mine.defaultAuthorPreview}
              </ToggleGroupItem>
            )}
            <ToggleGroupItem value="anonymous">{t("匿名代号")}</ToggleGroupItem>
            <ToggleGroupItem value="custom">{t("自定义署名")}</ToggleGroupItem>
          </ToggleGroup>
          {mode === "custom" && (
            <Input
              disabled={busy}
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={32}
              aria-label={t("署名")}
              placeholder={t("署名（1~32 字）")}
            />
          )}
          <Textarea
            disabled={busy}
            aria-label={t("更新说明")}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={300}
            placeholder={t("更新说明（选填）")}
          />
          <p className="text-xs text-muted-foreground">
            {kind === "plugin"
              ? t("人工审核通过后公开上架，可随时下架。")
              : t("按社区审核设置上架，可随时下架。")}
          </p>
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => close(false)}
          >
            {t("取消")}
          </Button>
          <Button
            disabled={busy || !ok || (mode === "custom" && !name.trim())}
            onClick={submit}
          >
            {busy && <Spinner />}
            {busy
              ? t("提交中…")
              : old?.moderationLocked
                ? t("修改后重新提交审核")
                : t("提交审核")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
