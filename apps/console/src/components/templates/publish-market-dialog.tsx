import { useState, useEffect, useMemo } from "react"
import { CheckCircle2Icon } from "lucide-react"
import {
  marketApi,
  marketError,
  safeToPublish,
  type Kind,
  type Asset,
  type AuthorMode,
  type Scan,
} from "@/lib/market-api"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "../ui/dialog"
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "../ui/accordion"
import { Alert } from "../ui/alert"
import { Input } from "../ui/input"
import { Button } from "../ui/button"
import { Skeleton } from "../ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group"
import { useI18n } from "@/lib/i18n"
import { toast } from "../ui/toast"

const replacements: Record<string, string> = {
  private_url: "<私有地址已脱敏>",
  private_ip: "<内网地址已脱敏>",
  abs_unix_path: "<工作目录路径>",
  abs_windows_path: "<工作目录路径>",
  email: "<邮箱已脱敏>",
}
export function PublishMarketDialog({
  kind,
  localId,
  existing,
  preview,
  close,
  done,
}: {
  kind: Kind
  localId: string
  existing?: Asset
  preview: string
  close: () => void
  done: () => void
}) {
  const { t } = useI18n()
  const [scan, setScan] = useState<Scan>()
  const [retry, rescan] = useState(0)
  const [expanded, expand] = useState(false)
  const [error, fail] = useState("")
  const [busy, setBusy] = useState(false)
  // 未公开的昵称不从账户资料读取。匿名预览始终显式指定匿名模式。
  const named = !!preview && !/^星际松鼠#\d{4}$/.test(preview)
  const [mode, select] = useState<AuthorMode>(named ? "auto" : "anonymous")
  const [name, edit] = useState("")
  const [log, update] = useState("")
  const [remaining, countDown] = useState(0)
  const [quota, setQuota] = useState(false)
  useEffect(() => {
    if (!remaining) return
    const timer = window.setTimeout(() => countDown(remaining - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [remaining])
  const allowed = safeToPublish(scan)
  const content = useMemo(
    () =>
      scan && safeToPublish(scan)
        ? JSON.stringify(scan.previewPayload, null, 2)
        : "",
    [scan]
  )
  useEffect(() => {
    const c = new AbortController()
    setScan(undefined)
    fail("")
    void marketApi
      .scan(kind, localId, c.signal)
      .then((result) => {
        if (!c.signal.aborted) setScan(result)
      })
      .catch((e) => {
        if (!c.signal.aborted) fail(marketError(e))
      })
    return () => c.abort()
  }, [kind, localId, retry])
  const disabled =
    !allowed || busy || remaining > 0 || (mode === "custom" && !name.trim())
  async function submit() {
    if (disabled || !scan) return
    setBusy(true)
    fail("")
    try {
      const { asset } = await marketApi.publish(
        kind,
        localId,
        mode,
        name,
        log,
        scan.payloadSha256
      )
      toast.add({
        type: "success",
        title: t(asset.reviewStatus === "approved" ? "已上架" : "已提交审核"),
      })
      done()
    } catch (e) {
      const { code, details } = e as {
        code?: string
        details?: { retryAfterSec?: number }
      }
      setQuota(code === "market_quota_exceeded")
      const seconds = details?.retryAfterSec
      if (seconds && Number.isSafeInteger(seconds) && seconds > 0)
        countDown(seconds)
      if (
        code === "market_secret_detected" ||
        code === "market_version_conflict"
      )
        setScan(undefined)
      fail(marketError(e))
      setBusy(false)
    }
  }
  const hits =
    scan?.findings.filter(
      (f) => allowed || f.severity === "block" || f.ruleId === "secret_token"
    ) ?? []
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!busy && !v) close()
      }}
    >
      <DialogContent className="flex max-h-[88dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="px-5 pt-5 pb-3">
          <DialogTitle>
            {t(existing ? "发布新版本" : "推送到社区市场")}
          </DialogTitle>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-3 text-sm wrap-anywhere">
          {existing?.reviewStatus === "rejected" && (
            <Alert variant="destructive">
              {t("审核未通过")} ·{" "}
              <bdi data-i18n-ignore>{existing.reviewReason}</bdi>
            </Alert>
          )}
          {!scan &&
            !error &&
            [1, 2, 3].map((i) => <Skeleton key={i} className="h-14" />)}
          {scan && (
            <>
              {!allowed ? (
                <Alert variant="destructive">
                  {t("疑似密钥或访问令牌，已阻止发布")} · {hits.length}
                  <span>{t("请移除敏感内容后重新扫描")}</span>
                </Alert>
              ) : hits.length ? (
                <Alert variant="warning">
                  {t("将自动脱敏")} · {hits.length}
                  <span>{t("仅替换上传副本，不影响本机原模板。")}</span>
                </Alert>
              ) : (
                <Alert className="border-success-border bg-success-soft text-success-foreground">
                  <CheckCircle2Icon />
                  {t("未发现敏感信息，可直接发布")}
                </Alert>
              )}
              {hits.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  {hits
                    .slice(0, expanded || !allowed ? hits.length : 4)
                    .map((hit, i) => (
                      <div
                        key={i}
                        className="rounded-lg bg-muted/60 px-3 py-2 font-mono text-xs break-all"
                      >
                        {hit.field} · L{hit.line}{" "}
                        {allowed ? (
                          <>
                            <span className="text-muted-foreground line-through">
                              {hit.matchPreview}
                            </span>{" "}
                            →{" "}
                            <span className="text-warning-foreground">
                              {t(replacements[hit.ruleId ?? ""] ?? "已脱敏")}
                            </span>
                          </>
                        ) : (
                          "****"
                        )}
                      </div>
                    ))}
                  {!expanded && hits.length > 4 && allowed && (
                    <Button variant="ghost" onClick={() => expand(true)}>
                      {t("展开全部")} ({hits.length})
                    </Button>
                  )}
                </div>
              )}
              {allowed && (
                <>
                  <Accordion>
                    <AccordionItem value="preview">
                      <AccordionTrigger>
                        {t("预览即将上传的内容")}
                      </AccordionTrigger>
                      <AccordionContent>
                        <pre
                          data-i18n-ignore
                          className="max-h-64 overflow-auto rounded-lg bg-muted/60 p-3 text-xs whitespace-pre-wrap"
                        >
                          {content}
                        </pre>
                      </AccordionContent>
                    </AccordionItem>
                  </Accordion>
                  <ToggleGroup
                    aria-label={t("署名方式")}
                    disabled={busy}
                    size="sm"
                    className="flex-wrap rounded-lg bg-muted p-0.5"
                    value={[mode]}
                    onValueChange={(v) => {
                      if (v[0]) select(v[0] as AuthorMode)
                    }}
                  >
                    {named && (
                      <ToggleGroupItem value="auto">
                        {t("使用公开昵称")}
                      </ToggleGroupItem>
                    )}
                    <ToggleGroupItem value="anonymous">
                      {t("匿名代号")}
                    </ToggleGroupItem>
                    <ToggleGroupItem value="custom">
                      {t("自定义署名")}
                    </ToggleGroupItem>
                  </ToggleGroup>
                  {mode === "custom" ? (
                    <Input
                      disabled={busy}
                      maxLength={32}
                      value={name}
                      aria-label={t("自定义署名")}
                      placeholder={t("输入本次署名（1~32 字）")}
                      onChange={(e) => edit(e.target.value)}
                    />
                  ) : (
                    <bdi data-i18n-ignore>
                      {mode === "anonymous" && named ? t("匿名代号") : preview}
                    </bdi>
                  )}
                  {existing && (
                    <>
                      <span className="text-xs text-muted-foreground">
                        {t("更新至")} v{existing.version + 1} ·{" "}
                        {existing.installCount} {t("次安装")}
                      </span>
                      <Input
                        disabled={busy}
                        aria-label={t("更新说明")}
                        maxLength={300}
                        placeholder={t("本次更新摘要（可选）")}
                        value={log}
                        onChange={(e) => update(e.target.value)}
                      />
                    </>
                  )}
                  <span className="text-xs text-muted-foreground">
                    {t("通过审核后公开展示，可随时撤回下架。")}
                  </span>
                </>
              )}
            </>
          )}
        </div>
        {error && (
          <Alert
            className="mx-5 w-auto"
            variant={quota || remaining ? "warning" : "destructive"}
          >
            {t(error)}{" "}
            {remaining > 0 && <span className="font-mono">{remaining}s</span>}
            {quota && (
              <Button variant="ghost" size="sm" onClick={done}>
                {t("管理我的发布")}
              </Button>
            )}
          </Alert>
        )}
        <DialogFooter className="border-t border-border/50 bg-muted/50 px-5 py-3.5">
          <Button variant="ghost" disabled={busy} onClick={close}>
            {t("取消")}
          </Button>
          {!allowed && (scan || error) && (
            <Button variant="secondary" onClick={() => rescan(retry + 1)}>
              {t("重新扫描")}
            </Button>
          )}
          <Button disabled={disabled} onClick={submit}>
            {t(busy ? "提交中…" : existing ? "发布新版本" : "确认发布")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
