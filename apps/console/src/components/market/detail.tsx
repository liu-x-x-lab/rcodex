import { useState, useEffect } from "react"
import type { PluginView } from "@/lib/plugins-api"
import {
  conflictFromError,
  type InstallChoice,
} from "@/lib/skill-marketplace-sources"
import { useMarketInstall } from "../skills/market-install-confirm"
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetHeader,
  SheetFooter,
} from "../ui/sheet"
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogFooter,
} from "../ui/alert-dialog"
import { Alert } from "../ui/alert"
import { Button } from "../ui/button"
import { Checkbox } from "../ui/checkbox"
import { Skeleton } from "../ui/skeleton"
import { toast } from "../ui/toast"
import { call, additions, type Item, type Detail } from "./bundle"
import { ReportView, useCopy, profile, failure } from "./report"

export function BundleDetail({
  item,
  installed,
  close,
  done,
}: {
  item: Item
  installed?: PluginView[]
  close: () => void
  done: (id?: string) => void
}) {
  const t = useCopy(),
    { id, kind } = item,
    path = "assets/" + encodeURIComponent(id)
  const [data, setData] = useState<Detail>(),
    [error, setError] = useState<unknown>(),
    [rev, setRev] = useState(0),
    [busy, setBusy] = useState(false),
    [confirm, setConfirm] = useState(false),
    [ack, setAck] = useState(false)
  const { dialog, resolveConflict } = useMarketInstall([])
  useEffect(() => {
    const c = new AbortController()
    call<{ asset: Detail }>(kind, path, undefined, c.signal).then(
      ({ asset }) => {
        if (c.signal.aborted) return
        if (
          asset.id !== id ||
          asset.kind !== kind ||
          !/^([a-f0-9]{64})$/.test(asset.bundleSha256) ||
          !asset.fileTree?.length ||
          !Array.isArray(asset.sanitizeReport?.riskFlags) ||
          !Array.isArray(asset.sanitizeReport.warnings) ||
          (kind === "plugin" && !asset.permissions?.fingerprint)
        ) {
          setError({ status: 409 })
          return
        }
        setData(asset)
      },
      (e) => {
        if (!c.signal.aborted) setError(e)
      }
    )
    return () => c.abort()
  }, [kind, id, path, rev])
  const local = installed?.find((v) => v.marketplaceId === id),
    p = data?.permissions
  const extra = local && p ? additions(p, local) : []
  const changed = local?.profile && p && local.profile !== p.executionProfile
  const disabled = t("安装后默认未启用，核对安全后请到「已安装」手动开启。")
  async function install(choice?: InstallChoice) {
    if (busy || !data || (kind === "plugin" && (!ack || !confirm || !p))) return
    setBusy(true)
    setError(undefined)
    try {
      const result = await call<{ plugin?: PluginView }>(
        kind,
        path + "/install",
        {
          version: data.version,
          bundleSha256: data.bundleSha256,
          ...(p
            ? {
                confirmRiskAcknowledged: true,
                acknowledgedFingerprint: p.fingerprint,
                conflictMode: local ? "upgrade" : undefined,
              }
            : {
                conflictMode: choice?.conflictStrategy,
                newId:
                  choice?.conflictStrategy === "rename"
                    ? choice.targetSkillId
                    : undefined,
              }),
        }
      )
      toast.add({
        title: p ? disabled : t("已安装技能"),
        type: "success",
      })
      close()
      done(result.plugin?.id)
    } catch (e) {
      setBusy(false)
      setAck(false)
      setConfirm(false)
      const conflict = conflictFromError(e)
      if (kind === "skill" && conflict) {
        // 改名也可能冲突，不能把第二次冲突解释为覆盖原名授权。
        if (choice?.conflictStrategy === "rename") {
          setError(e)
          return
        }
        resolveConflict(id, data.title, conflict, install)
        return
      }
      setError(e)
      if ((e as { status: number }).status === 409) setData(undefined)
    }
  }
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
    >
      <SheetContent className="data-[side=right]:w-full sm:max-w-[480px]">
        <SheetHeader>
          <SheetTitle className="break-all">
            {data?.title ?? item.title}
          </SheetTitle>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 [overflow-wrap:anywhere] [&>*]:shrink-0">
          {!!error && (
            <Alert variant="destructive">
              {(error as { code: string }).code === "plugin_permission_changed"
                ? t("权限已变化，请刷新并重新确认")
                : failure(error, t)}
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setData(undefined)
                  setError(undefined)
                  setRev((n) => n + 1)
                }}
              >
                {t("刷新")}
              </Button>
            </Alert>
          )}
          {!data && !error && <Skeleton className="h-28" />}
          {data && (
            <>
              <bdi data-i18n-ignore>
                by {data.authorName} · v{data.version}
              </bdi>
              <p data-i18n-ignore>{data.summary}</p>
              <ReportView data={data} />
            </>
          )}
        </div>
        {data && (
          <SheetFooter>
            <p className="text-xs text-muted-foreground">
              {p ? disabled : t("仅保存到本地，不会自动运行脚本")}
            </p>
            <Button
              disabled={busy || data.reviewStatus !== "approved"}
              onClick={() => (p ? setConfirm(true) : void install())}
            >
              {busy
                ? t("安装中…")
                : p
                  ? local
                    ? t("升级插件")
                    : t("安装插件")
                  : t("安装技能")}
            </Button>
          </SheetFooter>
        )}
        {dialog}
        {confirm && data && p && (
          <AlertDialog
            open
            onOpenChange={(open) => {
              if (!open && !busy) {
                setConfirm(false)
                setAck(false)
              }
            }}
          >
            <AlertDialogContent className="max-h-[88dvh] overflow-y-auto [overflow-wrap:anywhere]">
              <AlertDialogTitle>
                {local ? t("升级社区插件") : t("安装社区插件")}「{data.title}」?
              </AlertDialogTitle>
              <bdi data-i18n-ignore>
                by {data.authorName} · v{data.version}
              </bdi>
              {(changed || extra.length > 0) && (
                <Alert variant="warning">
                  {t("新版本权限已变化，请重新核对")}
                  {extra.map((c) => (
                    <div
                      key={c}
                      className="rounded bg-destructive-soft p-1 text-destructive-foreground"
                    >
                      + {t("新增权限")} · {c}
                    </div>
                  ))}
                  {changed && local?.profile && (
                    <strong>
                      {profile(local.profile, t)} →{" "}
                      {profile(p.executionProfile, t)}
                    </strong>
                  )}
                </Alert>
              )}
              <ReportView data={data} files={false} />
              <Alert variant="info">{disabled}</Alert>
              <label className="flex cursor-pointer items-center gap-2.5 rounded-lg bg-muted/65 px-3 py-2.5 text-xs">
                <Checkbox
                  checked={ack}
                  disabled={busy}
                  onCheckedChange={setAck}
                />
                {t("我已核对来源与权限，确认安装")}
              </label>
              <AlertDialogFooter>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setAck(false)
                    setConfirm(false)
                  }}
                >
                  {t("取消")}
                </Button>
                <Button disabled={!ack || busy} onClick={() => void install()}>
                  {local ? t("确认升级") : t("确认安装")}
                </Button>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </SheetContent>
    </Sheet>
  )
}
