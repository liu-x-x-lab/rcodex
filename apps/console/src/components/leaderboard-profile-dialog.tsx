import { TrophyIcon } from "lucide-react"
import { Alert, AlertDescription } from "./ui/alert"
import { Spinner } from "./ui/spinner"
import { useState, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { toast } from "@/components/ui/toast"
import { AccountUserAvatar } from "./account-user-avatar"
import {
  useAccountProfile,
  DEFAULT_ACCOUNT_DISPLAY_NAME,
  refreshGlobalAccountProfile,
  setGlobalAccountProfile,
} from "@/lib/account-profile-state"
import { platformApi } from "@/lib/platform-api"
import { leaderboardApi } from "@/lib/leaderboard-api"
import {
  notifyLeaderboardChange,
  syncCustomAvatar,
} from "@/lib/leaderboard-profile"
import { publicProfilePatch, validPublicName } from "@/lib/leaderboard-settings"
import { getActiveRemoteNode } from "@/lib/remote-node-selection"
import { useI18n } from "@/lib/i18n"
import { GatewayApiError } from "@/lib/gateway-api"

export function RankPreview({
  today,
  rank,
  percent,
}: {
  today: boolean
  rank?: number | null
  percent?: number | null
}) {
  const { t } = useI18n()
  const digits = "font-mono font-semibold tabular-nums"
  if (rank == null)
    return (
      <>
        {t(today ? "今日用量超越" : "超越")}{" "}
        <strong className={digits}>{percent}%</strong> {t("开发者")}
      </>
    )
  return (
    <>
      {t(today ? "今日模拟排名" : "模拟排名")}{" "}
      <strong className={digits}>#{rank}</strong>
      {percent != null && (
        <>
          {" "}
          · {t("超越")} <strong className={digits}>{percent}%</strong>
        </>
      )}
    </>
  )
}

export function LeaderboardProfileDialog({
  editing,
  enableTelemetry = false,
  previewHint,
  close,
}: {
  editing: boolean
  enableTelemetry?: boolean
  previewHint?: ReactNode
  close: (saved: boolean) => void
}) {
  const { t } = useI18n()
  const { profile, displayName } = useAccountProfile()
  const initial =
    displayName === DEFAULT_ACCOUNT_DISPLAY_NAME ? "" : displayName
  const [draft, setDraft] = useState<string | null>(null)
  const name = draft ?? initial
  const [saving, setSaving] = useState(false)
  const [error, fail] = useState("")
  const [touched, touch] = useState(false)
  const showInput = editing || !validPublicName(initial) || draft !== null
  const invalid = !validPublicName(name)
  const dirty = name.trim() !== initial.trim()
  async function save() {
    touch(true)
    const patch = publicProfilePatch(name, displayName, enableTelemetry)
    if (!profile || !patch || saving || (editing && !dirty)) return
    const signal = getActiveRemoteNode().signal
    setSaving(true)
    fail("")
    try {
      if (editing) {
        // 修改名片不重复授权公开，避免并发隐身后被意外重新上榜。
        const result = await platformApi.updateAccountProfile({
          displayName: name.trim(),
        })
        if (signal.aborted) return
        setGlobalAccountProfile(result.profile)
        close(true)
        notifyLeaderboardChange()
        return
      }
      const result = await leaderboardApi.profile(patch)
      if (signal.aborted) return
      if (!result.profile.publicOptIn) throw new Error()
      if (patch.displayName)
        await refreshGlobalAccountProfile({ force: true, silent: true })
      if (signal.aborted) return
      close(true)
      notifyLeaderboardChange()
      if (profile.avatarMode === "custom") {
        void syncCustomAvatar(profile).catch(() => {
          if (!signal.aborted)
            toast.add({
              type: "warning",
              title: t("榜单头像同步失败，请重新上传"),
            })
        })
      }
    } catch (e) {
      fail(
        e instanceof GatewayApiError && e.status === 400
          ? "请检查昵称格式或换一个昵称"
          : editing
            ? "设置未保存，请重试"
            : "未能加入公开榜，请稍后重试"
      )
      setSaving(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) close(false)
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t(
              editing
                ? "修改昵称"
                : enableTelemetry
                  ? "开启统计并加入公开榜"
                  : "加入公开榜"
            )}
          </DialogTitle>
          {!editing && (
            <DialogDescription>
              {t(
                enableTelemetry
                  ? "将开启匿名用量统计，仅公开榜单资料与聚合用量，随时可关闭或撤出。"
                  : "仅公开榜单头像、昵称与聚合用量，随时可在公开设置中撤出。"
              )}
            </DialogDescription>
          )}
        </DialogHeader>
        {!editing && previewHint && (
          <div className="flex items-center gap-2 rounded-lg bg-muted/55 px-3 py-2 text-xs text-foreground tabular-nums">
            <TrophyIcon className="size-3.5 shrink-0 text-[var(--brand-dot)]" />
            <span>{previewHint}</span>
          </div>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>
              {t(error)}
              {enableTelemetry && (
                <span>{t("匿名统计可能已开启，可在公开设置中查看或关闭。")}</span>
              )}
            </AlertDescription>
          </Alert>
        )}
        <div
          className={
            showInput
              ? "flex min-w-0 items-center gap-3"
              : "flex min-w-0 items-center gap-3 rounded-xl bg-muted/65 px-3.5 py-3"
          }
        >
          <AccountUserAvatar size="lg" />
          {showInput ? (
            <Field className="min-w-0" data-invalid={touched && invalid}>
              <FieldLabel htmlFor="rank-name">{t("榜单昵称")}</FieldLabel>
              <Input
                id="rank-name"
                autoFocus
                disabled={saving}
                value={name}
                onBlur={() => touch(true)}
                aria-invalid={touched && invalid}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.nativeEvent.isComposing &&
                    !e.repeat
                  ) {
                    e.preventDefault()
                    void save()
                  }
                }}
                onChange={(e) => {
                  setDraft(e.target.value)
                  fail("")
                }}
              />
              {touched && invalid ? (
                <FieldError>
                  {t(
                    name.trim() === DEFAULT_ACCOUNT_DISPLAY_NAME
                      ? "请使用个性昵称"
                      : "请输入 2 至 24 个字符，不含链接或控制字符"
                  )}
                </FieldError>
              ) : (
                displayName === DEFAULT_ACCOUNT_DISPLAY_NAME &&
                !name && (
                  <span className="text-xs text-muted-foreground">
                    {t("默认名称「管理员」不可直接上榜，请自定义昵称")}
                  </span>
                )
              )}
            </Field>
          ) : (
            <>
              <bdi
                data-i18n-ignore
                className="min-w-0 flex-1 truncate text-sm font-medium"
              >
                {displayName}
              </bdi>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={saving}
                onClick={() => setDraft(initial)}
              >
                {t("改昵称")}
              </Button>
            </>
          )}
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={saving}
            onClick={() => close(false)}
          >
            {t("取消")}
          </Button>
          <Button
            disabled={!profile || saving || (editing && !dirty)}
            onClick={save}
          >
            {saving && <Spinner data-icon="inline-start" />}
            {t(
              editing
                ? "保存设置"
                : enableTelemetry
                  ? "开启并加入公开榜"
                  : "确认加入公开榜"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
