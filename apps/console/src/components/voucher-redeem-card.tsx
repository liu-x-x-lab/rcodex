import * as React from "react"
import { CircleAlertIcon, CircleCheckIcon, ExternalLinkIcon } from "lucide-react"
import { VoucherKeyDialog, VoucherKeyForm } from "@/components/voucher-key-dialog"
import { Button, buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { toast } from "@/components/ui/toast"
import { useI18n } from "@/lib/i18n"
import { platformApi, type VoucherStatus } from "@/lib/platform-api"
import { getVoucherError, getVoucherMode } from "@/lib/voucher-redeem"

const frame = "rounded-xl border border-border bg-card px-4 py-2.5"

function VoucherPortalLink() {
  const { t } = useI18n()
  return (
    <a
      className={buttonVariants({ variant: "ghost", size: "sm" })}
      href="https://tokenz.vip/sign-up?aff=bGo4"
      target="_blank"
      rel="noopener noreferrer"
    >
      {t("前往中转站")}
      <ExternalLinkIcon aria-hidden="true" />
    </a>
  )
}

export function VoucherRedeemCard({
  onProviderChanged,
}: {
  onProviderChanged: (providerId: string) => void
}) {
  const { t, dateLocale } = useI18n()
  const requestRef = React.useRef<AbortController | null>(null)
  const [status, setStatus] = React.useState<VoucherStatus>()
  const [statusError, setStatusError] = React.useState(false)
  const [dialogOpen, setDialogOpen] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  const [keyError, setKeyError] = React.useState("")

  const loadStatus = React.useCallback(async () => {
    if (requestRef.current) return
    const controller = new AbortController()
    requestRef.current = controller
    setStatusError(false)
    try {
      const result = await platformApi.getVoucherStatus(controller.signal)
      if (!controller.signal.aborted) setStatus(result)
    } catch {
      if (!controller.signal.aborted) setStatusError(true)
    } finally {
      if (requestRef.current === controller) requestRef.current = null
    }
  }, [])

  React.useEffect(() => {
    void loadStatus()
    return () => {
      requestRef.current?.abort()
      requestRef.current = null
    }
  }, [loadStatus])

  async function saveKey(apiKey: string) {
    if (requestRef.current || !status) return
    const controller = new AbortController()
    requestRef.current = controller
    setSaving(true)
    setKeyError("")
    try {
      const result = await platformApi.upgradeVoucherToPersonalKey(
        { apiKey, refreshModels: true },
        controller.signal
      )
      if (controller.signal.aborted) return
      const nextMode = getVoucherMode(result)
      const firstSetup = getVoucherMode(status) === "unactivated"
      setStatus(result)
      setDialogOpen(false)
      toast.add({
        type: "success",
        title: t(nextMode === "trial_encrypted" ? "体验已启用" : firstSetup ? "rCodex 算力已启用" : "Key 已替换"),
      })
      onProviderChanged(result.providerId)
    } catch (error) {
      if (!controller.signal.aborted) setKeyError(getVoucherError(error))
    } finally {
      if (requestRef.current === controller) {
        requestRef.current = null
        setSaving(false)
      }
    }
  }

  if (!status) {
    return statusError ? (
      <section className={`${frame} flex flex-wrap items-center justify-between gap-2`}>
        <p role="alert" className="text-sm text-destructive">
          {t("算力状态加载失败")}
        </p>
        <Button variant="outline" size="sm" onClick={() => void loadStatus()}>
          {t("重试")}
        </Button>
      </section>
    ) : (
      <div
        className={`${frame} flex h-[54px] items-center justify-between gap-4`}
        role="status"
        aria-label={t("加载算力状态")}
      >
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-8 w-28 sm:w-48" />
      </div>
    )
  }

  const mode = getVoucherMode(status)
  const keyForm = {
    busy: saving,
    error: keyError,
    onClearError: () => setKeyError(""),
    onSubmit: (apiKey: string) => void saveKey(apiKey),
  }

  if (mode !== "unactivated") {
    const trial = mode === "trial_encrypted" ? status.trial ?? {} : null
    const expiry = trial?.expiresAt ? new Date(trial.expiresAt) : undefined
    const expiryLabel = expiry && Number.isFinite(expiry.valueOf())
      ? new Intl.DateTimeFormat(dateLocale, { dateStyle: "medium", timeStyle: "short" }).format(expiry)
      : undefined
    const expired = trial?.expired === true
    return (
      <section className={`${frame} flex flex-wrap items-center justify-between gap-x-4 gap-y-2`}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            {expired ? (
              <CircleAlertIcon className="size-4 shrink-0 text-warning-foreground" aria-hidden="true" />
            ) : (
              <CircleCheckIcon className="size-4 shrink-0 text-green-600 dark:text-green-400" aria-hidden="true" />
            )}
            {t(expired ? "体验已到期" : trial ? "体验中" : "rCodex 算力已启用")}
          </h2>
          {trial?.label && (
            <span data-i18n-ignore="true" className="max-w-full text-xs break-all text-muted-foreground">
              {trial.label}
            </span>
          )}
          {expiryLabel && (
            <time dateTime={trial?.expiresAt} className="text-xs text-muted-foreground">
              {t("有效期至 {date}").replace("{date}", expiryLabel)}
            </time>
          )}
          {status.modelCount !== undefined && (
            <span className="text-xs tabular-nums text-muted-foreground">
              {t(`${status.modelCount} 个模型`)}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <VoucherKeyDialog
            {...keyForm}
            open={dialogOpen}
            onOpenChange={(open) => {
              setDialogOpen(open)
              setKeyError("")
            }}
          />
          <VoucherPortalLink />
        </div>
      </section>
    )
  }

  return (
    <section className={`${frame} flex flex-col items-start gap-2 sm:flex-row sm:flex-wrap sm:gap-3`}>
      <h2 className="flex min-h-8 items-center text-sm font-semibold">{t("rCodex 算力")}</h2>
      <VoucherKeyForm {...keyForm} inline />
      <VoucherPortalLink />
    </section>
  )
}
