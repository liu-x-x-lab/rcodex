import { useState, type ReactNode } from "react"
import {
  KeyRoundIcon,
  LockIcon,
  UnlockIcon,
  RefreshCwIcon,
  SlidersHorizontalIcon,
} from "lucide-react"
import { useI18n } from "@/lib/i18n"
import type { OpenVikingComponentSnapshot } from "@/lib/platform-api"
import { draft, type ModelSettings } from "@/lib/openviking-model-config"
import { KeyField, ModelFields } from "./openviking-model-fields"
import { useOpenVikingModels } from "./use-openviking-models"
import { Alert, AlertAction, AlertDescription } from "./ui/alert"
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogHeader,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "./ui/alert-dialog"
import { Checkbox } from "./ui/checkbox"
import { Button } from "./ui/button"
import { Collapsible, CollapsibleContent } from "./ui/collapsible"
import { ItemSeparator } from "./ui/item"
import { MetaText, StatusDot } from "./ui/tag-meta"
import { Skeleton } from "./ui/skeleton"
import { Spinner } from "./ui/spinner"
import { Tooltip, TooltipTrigger, TooltipContent } from "./ui/tooltip"

function Summary({ model: m }: { model?: ModelSettings }) {
  const { t } = useI18n()
  return (
    <div className="flex flex-wrap items-center gap-x-2 rounded-lg bg-muted/60 px-3.5 py-2.5 text-xs wrap-anywhere">
      {m?.model || "—"}
      <MetaText>
        {[m?.provider, m?.apiBase].filter(Boolean).join(" · ")}
      </MetaText>
      {m?.dimension && (
        <span className="font-mono tabular-nums">
          {m.dimension} {t("维")}
        </span>
      )}
    </div>
  )
}
function Banner({
  children,
  action,
  variant = "warning",
}: {
  children: ReactNode
  action?: ReactNode
  variant?: "info" | "warning" | "destructive"
}) {
  return (
    <Alert
      variant={variant}
      className="flex flex-wrap items-center justify-between gap-2 has-data-[slot=alert-action]:pr-2.5"
    >
      <AlertDescription className="flex min-w-0 flex-1 basis-52 items-center gap-2 text-xs wrap-anywhere">
        {children}
      </AlertDescription>
      {action && <AlertAction className="static">{action}</AlertAction>}
    </Alert>
  )
}

export function OpenVikingModelConfigSection({
  snapshot,
}: {
  snapshot: OpenVikingComponentSnapshot
}) {
  if (!snapshot.config.enabled) return null
  return (
    <ConfigCard
      key={snapshot.runtime.status}
      degraded={snapshot.runtime.status === "degraded"}
    />
  )
}
function ConfigCard({ degraded }: { degraded: boolean }) {
  const { t } = useI18n()
  const s = useOpenVikingModels(degraded)
  const { data, busy, notice, dirty } = s
  const [confirmRestart, setConfirmRestart] = useState<boolean | null>(null)
  const [ack, setAck] = useState(false)
  if (s.offline)
    return (
      <div className="flex min-w-0 items-center justify-between gap-2 rounded-xl tonal-surface px-5 py-3">
        <StatusDot tone="warning">
          {t("OpenViking 暂不可用，恢复连接后可查看模型配置")}
        </StatusDot>
        <Button
          variant="secondary"
          size="xs"
          disabled={busy}
          onClick={s.reload}
        >
          {busy && <Spinner />}
          {t("重新检查")}
        </Button>
      </div>
    )
  if (!data) return <Skeleton className="h-64 w-full rounded-xl" />
  const writable =
    data.accessMode === "writable" && !!data.file && !!data.revision
  const models = data.file ?? data.runtime
  const needKey = data.readonlyReason === "root_key_required"
  const rootSaved = data.credentialSource === "root_key"
  const manage =
    data.connectionSource !== "env" &&
    data.accessMode !== "unsupported" &&
    (rootSaved || needKey)
  const locked = busy || dirty
  const disabled =
    busy || !dirty || s.invalid || notice === "conflict" || !!s.root
  function requestSave(restart: boolean) {
    if (s.risk) {
      setAck(false)
      setConfirmRestart(restart)
    } else void s.save(restart)
  }
  const check = (
    <Button
      size="xs"
      variant="secondary"
      disabled={busy || (notice !== "conflict" && (dirty || !!s.root))}
      onClick={s.reload}
    >
      {t(notice === "conflict" ? "重新拉取配置" : "立即检查")}
    </Button>
  )
  const restartButton = (
    <Button
      variant="secondary"
      size="xs"
      disabled={locked || !!s.root}
      onClick={s.restart}
    >
      {t("立即重启生效")}
    </Button>
  )
  return (
    <section className="min-w-0">
      <h3 className="mb-2 px-1 text-xs font-medium text-muted-foreground">
        {t("OpenViking 模型配置")}
      </h3>
      <div className="tonal-form flex min-w-0 flex-col gap-5 rounded-xl tonal-surface p-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <SlidersHorizontalIcon className="size-4" />
          </span>
          <StatusDot tone={writable ? "success" : "muted"}>
            {t(writable ? "可编辑" : "只读")}
          </StatusDot>
          <MetaText className="font-mono">{data.version}</MetaText>
          <div className="ml-auto flex items-center gap-1">
            {manage && (
              <Button
                variant="ghost"
                size="xs"
                disabled={locked}
                onClick={() => {
                  s.setOpen(!s.open)
                  s.setRoot("")
                }}
              >
                <KeyRoundIcon />
                {t("管理密钥")}
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-xs"
              disabled={locked || !!s.root}
              aria-label={t("刷新模型配置")}
              onClick={s.reload}
            >
              {s.phase === "read" ? <Spinner /> : <RefreshCwIcon />}
            </Button>
          </div>
        </div>
        {!writable && (
          <Banner
            variant="info"
            action={
              needKey &&
              !s.open && (
                <Button
                  size="xs"
                  variant="secondary"
                  onClick={() => s.setOpen(true)}
                >
                  {t("填写管理密钥")}
                </Button>
              )
            }
          >
            {t(
              needKey
                ? "当前密钥仅支持查看，填入管理密钥后可修改"
                : data.readonlyReason === "env_root_key_required"
                  ? "当前连接由环境变量托管，请配置管理密钥环境变量后修改"
                  : data.accessMode === "unsupported"
                    ? "当前 OpenViking 版本暂不支持在线修改模型，请在服务端更新配置或升级版本"
                    : "启动配置只读，请在服务端修改"
            )}
          </Banner>
        )}
        {manage && s.open && (
          <Collapsible open={s.open}>
            <CollapsibleContent className="rounded-lg bg-muted/60 p-3.5">
              <div inert={locked}>
                <KeyField
                  label={t("管理密钥")}
                  value={s.root}
                  onChange={s.setRoot}
                  placeholder={t(
                    rootSaved
                      ? "已配置（****），输入新密钥以更换"
                      : "填写管理密钥"
                  )}
                  error={
                    s.denied
                      ? t("该密钥没有修改权限，请使用管理员密钥")
                      : undefined
                  }
                />
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button
                  size="xs"
                  disabled={locked || !s.root.trim() || /[*•…]/.test(s.root)}
                  onClick={() => s.saveRoot(false)}
                >
                  {s.phase === "key" && <Spinner />}
                  {t("验证并保存")}
                </Button>
                {rootSaved && (
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={locked}
                    onClick={() => s.saveRoot(true)}
                  >
                    {t("清空管理密钥")}
                  </Button>
                )}
              </div>
            </CollapsibleContent>
          </Collapsible>
        )}
        {s.elapsed !== null ? (
          <Banner variant="info">
            <Spinner />
            <span className="tabular-nums">
              {t("正在重启 OpenViking，等待服务恢复")} ({s.elapsed}s)
            </span>
          </Banner>
        ) : notice === "timeout" ? (
          <Banner action={check}>{t("重启等待超时，请检查服务状态")}</Banner>
        ) : notice === "manual" ? (
          <Banner>
            {t(
              "配置已保存，但当前部署方式不支持远程重启，请手动重启 OpenViking 生效"
            )}
          </Banner>
        ) : notice === "conflict" ? (
          <Banner action={check}>
            {t("配置已在外部更新，请刷新最新配置后再修改")}
          </Banner>
        ) : (
          <>
            {notice && <Banner variant="destructive">{t(notice)}</Banner>}
            {data.pendingRestart && (
              <Banner
                action={
                  writable &&
                  (dirty || s.root ? (
                    <Tooltip>
                      <TooltipTrigger render={<span tabIndex={0} />}>
                        {restartButton}
                      </TooltipTrigger>
                      <TooltipContent>
                        {t("请先保存或放弃当前修改")}
                      </TooltipContent>
                    </Tooltip>
                  ) : (
                    restartButton
                  ))
                }
              >
                {t("新配置已保存，重启 OpenViking 后生效")}
              </Banner>
            )}
          </>
        )}
        <ItemSeparator className="my-0 bg-border/45" />
        {models?.rawText ? (
          <pre className="overflow-x-auto rounded-lg bg-muted/60 p-3 font-mono text-xs">
            {models.rawText}
          </pre>
        ) : (
          <div inert={busy || !!s.root} className="flex min-w-0 flex-col gap-4">
            <h4 className="text-sm font-medium">
              {t("对话与记忆模型（VLM）")}
            </h4>
            {writable && data.file ? (
              <ModelFields
                model={data.file.vlm}
                providers={data.providers}
                value={s.vlm}
                change={s.setVlm}
              />
            ) : (
              <Summary model={models?.vlm} />
            )}
            <MetaText>{t("建议用轻量模型降低摘要费用")}</MetaText>
            <ItemSeparator className="my-0 bg-border/45" />
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-sm font-medium">
                {t("向量模型（Embedding）")}
              </h4>
              {!s.unlocked && (
                <MetaText>
                  <LockIcon />
                  {t("已锁定")}
                </MetaText>
              )}
              {writable && (
                <Button
                  className="ml-auto"
                  variant={s.unlocked ? "ghost" : "secondary"}
                  size="xs"
                  onClick={() => {
                    s.setEmbedding(draft(models?.embedding))
                    s.setUnlocked(!s.unlocked)
                  }}
                >
                  {s.unlocked ? <LockIcon /> : <UnlockIcon />}
                  {t(s.unlocked ? "取消并锁定" : "解锁修改")}
                </Button>
              )}
            </div>
            {s.unlocked && writable && data.file ? (
              <>
                <Banner>
                  {t(
                    "更换向量模型或维度可能导致已有历史记忆无法检索，请谨慎操作。"
                  )}
                </Banner>
                <ModelFields
                  dense
                  model={data.file.embedding}
                  providers={data.providers}
                  value={s.embedding}
                  change={s.setEmbedding}
                />
              </>
            ) : (
              <Summary model={models?.embedding} />
            )}
          </div>
        )}
        {writable && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-3">
            {dirty && (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={s.discard}
              >
                {t("放弃更改")}
              </Button>
            )}
            <div className="ml-auto flex flex-wrap justify-end gap-2">
              {["validate", "save"].includes(s.phase) && (
                <MetaText>
                  <Spinner />
                  {t(s.phase === "save" ? "保存中…" : "校验配置中…")}
                </MetaText>
              )}
              <Button
                variant="secondary"
                size="sm"
                disabled={disabled}
                onClick={() => requestSave(false)}
              >
                {t("仅保存")}
              </Button>
              <Button
                size="sm"
                disabled={disabled}
                onClick={() => requestSave(true)}
              >
                {t("保存并重启生效")}
              </Button>
            </div>
          </div>
        )}
      </div>
      <AlertDialog
        open={confirmRestart !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmRestart(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("确认修改向量模型？")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t(
                "变更向量模型或维度后，已有历史记忆的向量检索可能失效，系统不会自动重建索引。"
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="rounded-lg bg-muted/60 p-3 font-mono text-xs wrap-anywhere text-warning-foreground tabular-nums">
            {(["provider", "apiBase", "model", "dimension"] as const).map(
              (k) =>
                String(models?.embedding[k] ?? "") !== s.embedding[k] && (
                  <div key={k}>
                    {t(
                      {
                        provider: "接口类型",
                        apiBase: "接口地址",
                        model: "模型名称",
                        dimension: "向量维度",
                      }[k]
                    )}{" "}
                    {models?.embedding[k] || "—"} → {s.embedding[k] || "—"}
                  </div>
                )
            )}
          </div>
          <label className="flex cursor-pointer items-center gap-2.5 rounded-lg bg-muted/60 px-3 py-2.5 text-xs">
            <Checkbox checked={ack} onCheckedChange={setAck} />
            {t("我已了解风险，继续保存")}
          </label>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("取消")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={!ack || disabled}
              onClick={() => {
                if (ack && confirmRestart !== null) {
                  void s.save(confirmRestart, true)
                  setConfirmRestart(null)
                }
              }}
            >
              {t("确认继续")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
