import { Card } from "@/components/ui/card"
import { notifyLeaderboardChange } from "@/lib/leaderboard-profile"
import * as React from "react"
import { CameraIcon, CheckIcon, LogOutIcon, PencilIcon, XIcon } from "lucide-react"
import { AccountAvatarPickerDialog } from "@/components/account-avatar-picker-dialog"
import { AccountUserAvatar } from "@/components/account-user-avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { GatewayApiError } from "@/lib/gateway-api"
import { platformApi } from "@/lib/platform-api"
import {
  MAX_ACCOUNT_DISPLAY_NAME_LENGTH,
  markAccountProfileUnsupported,
  setGlobalAccountProfile,
  useAccountProfile,
  validateDisplayName,
} from "@/lib/account-profile-state"

/**
 * 系统管理概览顶部「个人资料」卡片：
 * - 展示只读账号名、支持点击头像打开预设/裁剪上传弹窗（支持预设形象与本地裁剪上传）；
 * - 支持行内修改昵称并实时同步侧栏名片与所有协作群视角；
 * - 提供退出登录快捷操作。
 */
export function AccountProfileCard({ onLogout }: { onLogout?: () => void }) {
  const { profile, displayName, supported } = useAccountProfile()
  const [editing, setEditing] = React.useState(false)
  const [draftName, setDraftName] = React.useState(displayName)
  const [savingName, setSavingName] = React.useState(false)
  const [avatarPickerOpen, setAvatarPickerOpen] = React.useState(false)

  React.useEffect(() => {
    if (!editing) {
      setDraftName(displayName)
    }
  }, [displayName, editing])

  const username = profile?.username || "admin"
  const validated = validateDisplayName(draftName)
  const nameDirty = validated.ok && validated.value !== displayName

  async function handleSaveName(e?: React.FormEvent) {
    if (e) e.preventDefault()
    if (savingName) return
    const check = validateDisplayName(draftName)
    if (!check.ok) {
      toast.add({ title: check.message, type: "error" })
      return
    }
    if (check.value === displayName) {
      setEditing(false)
      return
    }
    setSavingName(true)
    try {
      const resp = await platformApi.updateAccountProfile({ displayName: check.value })
      if (resp?.profile) {
        setGlobalAccountProfile(resp.profile)
        notifyLeaderboardChange()
      }
      setEditing(false)
      toast.add({ title: "个人昵称已更新", type: "success" })
    } catch (err) {
      if (err instanceof GatewayApiError && err.status === 404) {
        markAccountProfileUnsupported()
        setEditing(false)
        toast.add({ title: "当前 Gateway 版本暂不支持修改个人资料", type: "info" })
        return
      }
      toast.add({
        title: "保存昵称失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setSavingName(false)
    }
  }

  return (
    <>
      <section>
        <h2 className="mb-2 px-1 text-xs font-medium text-muted-foreground">个人资料</h2>
        <Card className="tonal-form gap-4 px-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3.5">
          <button
            type="button"
            disabled={!supported}
            onClick={() => setAvatarPickerOpen(true)}
            title={supported ? "点击更换头像" : "当前 Gateway 版本暂不支持修改头像"}
            aria-label="更换个人头像"
            className="group relative shrink-0 rounded-2xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-default"
          >
            <AccountUserAvatar size="xl" />
            {supported && (
              <span className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-2xl bg-black/45 text-white opacity-0 transition-opacity group-hover:opacity-100">
                <CameraIcon className="size-5" />
              </span>
            )}
          </button>

          <div className="flex min-w-0 flex-1 flex-col gap-1">
            {editing ? (
              <form
                onSubmit={(e) => void handleSaveName(e)}
                className="flex flex-wrap items-center gap-1.5"
              >
                <Input
                  value={draftName}
                  maxLength={MAX_ACCOUNT_DISPLAY_NAME_LENGTH}
                  placeholder="输入显示昵称"
                  aria-label="显示昵称"
                  autoFocus
                  disabled={savingName}
                  onChange={(e) => setDraftName(e.target.value)}
                  className="h-8 w-44 text-sm sm:w-52"
                />
                <Button
                  type="submit"
                  size="sm"
                  disabled={savingName || !nameDirty}
                >
                  {savingName ? <Spinner data-icon="inline-start" /> : <CheckIcon data-icon="inline-start" />}
                  保存
                </Button>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  disabled={savingName}
                  aria-label="取消编辑昵称"
                  onClick={() => {
                    setDraftName(displayName)
                    setEditing(false)
                  }}
                >
                  <XIcon />
                </Button>
              </form>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="truncate text-base font-semibold">{displayName}</h3>
                {supported && (
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label="编辑个人昵称"
                    title="编辑个人昵称"
                    className="size-7 text-muted-foreground hover:text-foreground"
                    onClick={() => {
                      setDraftName(displayName)
                      setEditing(true)
                    }}
                  >
                    <PencilIcon className="size-3.5" />
                  </Button>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className="font-mono">@{username}</span>
              {!supported && (
                <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
                  当前网关暂不支持在线修改资料
                </Badge>
              )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {supported && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setAvatarPickerOpen(true)}
            >
              <CameraIcon data-icon="inline-start" />
              更换头像
            </Button>
          )}
          {onLogout && (
            <Button type="button" size="sm" variant="secondary" onClick={onLogout}>
              <LogOutIcon data-icon="inline-start" />
              退出登录
            </Button>
          )}
        </div>
        </Card>
      </section>

      <AccountAvatarPickerDialog open={avatarPickerOpen} onOpenChange={setAvatarPickerOpen} />
    </>
  )
}
