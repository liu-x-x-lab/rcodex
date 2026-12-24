import { Card } from "@/components/ui/card"
import { ItemSeparator } from "@/components/ui/item"
import { useId, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  FieldGroup,
  Field,
  FieldLabel,
  FieldError,
} from "@/components/ui/field"
import { Switch } from "@/components/ui/switch"
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectGroup,
  SelectValue,
  SelectItem,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useI18n } from "@/lib/i18n"
import { useAccountProfile } from "@/lib/account-profile-state"
import { reportIntervals } from "@/lib/leaderboard-settings"
import { AccountUserAvatar } from "./account-user-avatar"
import { AccountAvatarPickerDialog } from "./account-avatar-picker-dialog"
import { LeaderboardProfileDialog } from "./leaderboard-profile-dialog"
import { useTelemetrySettings } from "./use-telemetry-settings"

const labels = {
  60: "每 1 小时",
  180: "每 3 小时",
  360: "每 6 小时",
  1440: "每天 1 次",
}

function TelemetryFields({ editAccount }: { editAccount?: () => void }) {
  const { t } = useI18n()
  const id = useId()
  const { profile, displayName } = useAccountProfile()
  const {
    report,
    listed,
    failed,
    checking,
    error,
    saving,
    save,
    refresh,
    joined,
  } = useTelemetrySettings()
  const [editor, setEditor] = useState<"join" | "name" | "avatar">()
  const items = reportIntervals.map((n) => ({
    value: String(n),
    label: t(labels[n]),
  }))
  const locked = report?.lockedByEnv
  const disabled = locked || saving || !report?.enabled
  return (
    <FieldGroup className="tonal-form gap-3 text-sm">
      {error && <FieldError role="alert">{error}</FieldError>}
      {failed && (
        <div role="alert" className="flex items-center justify-between gap-2">
          {report ? "暂时无法连接榜单服务" : "无法读取匿名统计设置"}
          <Button variant="secondary" disabled={saving} onClick={() => refresh()}>
            重试
          </Button>
        </div>
      )}
      {!report && !failed && <Skeleton className="h-28" />}
      {report && (
        <>
          <Field orientation="horizontal">
            <FieldLabel htmlFor={id + "stats"}>匿名统计</FieldLabel>
            {locked && (
              <span className="text-xs text-muted-foreground">
                已由环境变量关闭
              </span>
            )}
            <Switch
              id={id + "stats"}
              aria-label={t("匿名统计")}
              disabled={locked || saving}
              checked={!locked && report.enabled}
              onCheckedChange={(enabled) => void save({ enabled })}
            />
          </Field>
          <ItemSeparator className="my-0 bg-border/45" />
          <Field orientation="horizontal">
            <FieldLabel htmlFor={id + "interval"}>自动上报频率</FieldLabel>
            <Select
              items={items}
              disabled={disabled}
              value={String(report.tokenReportIntervalMinutes ?? 60)}
              onValueChange={(value) => {
                const next = reportIntervals.find((n) => String(n) === value)
                if (next && next !== report.tokenReportIntervalMinutes)
                  void save({ tokenReportIntervalMinutes: next })
              }}
            >
              <SelectTrigger id={id + "interval"} className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {items.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <ItemSeparator className="my-0 bg-border/45" />
          <Field orientation="horizontal">
            <FieldLabel htmlFor={id + "public"}>公开上榜</FieldLabel>
            <Switch
              id={id + "public"}
              aria-label={t("公开上榜")}
              disabled={
                disabled ||
                failed ||
                checking ||
                listed === undefined ||
                (!listed && !profile)
              }
              checked={!!listed && report.enabled && !locked}
              onCheckedChange={(v) => {
                if (v) setEditor("join")
                else void save(null)
              }}
            />
          </Field>
          <ItemSeparator className="my-0 bg-border/45" />
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <AccountUserAvatar />
              <bdi className="truncate" data-i18n-ignore="true">
                {displayName}
              </bdi>
            </div>
            {editAccount ? (
              <Button
                variant="secondary"
                disabled={saving || locked}
                onClick={editAccount}
              >
                修改资料
              </Button>
            ) : (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={saving || locked || !profile}
                  onClick={() => setEditor("avatar")}
                >
                  更换头像
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={saving || locked || !profile}
                  onClick={() => setEditor("name")}
                >
                  修改昵称
                </Button>
              </>
            )}
          </div>
        </>
      )}
      {editor === "avatar" && (
        <AccountAvatarPickerDialog
          open
          onOpenChange={(v) => {
            if (!v) setEditor(undefined)
          }}
        />
      )}
      {(editor === "join" || editor === "name") && (
        <LeaderboardProfileDialog
          editing={editor === "name"}
          close={(saved) => {
            setEditor(undefined)
            if (saved && editor === "join") joined()
          }}
        />
      )}
    </FieldGroup>
  )
}

export function TelemetrySettingsCard({
  editAccount,
}: {
  editAccount: () => void
}) {
  return (
    <section>
      <h2 className="mb-2 px-1 text-xs font-medium text-muted-foreground">匿名统计与排行榜</h2>
      <Card className="px-4"><TelemetryFields editAccount={editAccount} /></Card>

    </section>
  )
}
export function TelemetrySettingsDialog({ close }: { close: () => void }) {
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close()
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>公开设置</DialogTitle>
        </DialogHeader>
        <TelemetryFields />
      </DialogContent>
    </Dialog>
  )
}
