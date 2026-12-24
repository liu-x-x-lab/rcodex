import * as React from "react"
import { FolderOpenIcon, HardDriveIcon, RotateCcwIcon } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { WorkspaceDirectoryPicker } from "@/components/workspace-directory-picker"
import {
  canSaveManagedWorkspaceRoot,
  extractManagedWorkspaceError,
  formatDiskSpaceLabel,
} from "@/lib/managed-workspace-root"
import {
  platformApi,
  type ManagedWorkspaceRootSnapshot,
} from "@/lib/platform-api"

interface SystemManagedWorkspaceCardProps {
  refreshSignal?: number
  onSaved?: () => Promise<void> | void
}

/**
 * 默认工作空间根目录设置卡片：
 * 展示当前生效目录与磁盘余量，支持目录浏览器选取自定义路径或一键恢复默认。
 */
export function SystemManagedWorkspaceCard({
  refreshSignal = 0,
  onSaved,
}: SystemManagedWorkspaceCardProps) {
  const [snapshot, setSnapshot] = React.useState<ManagedWorkspaceRootSnapshot | null>(null)
  const [draftPath, setDraftPath] = React.useState("")
  const [loading, setLoading] = React.useState(true)
  const [saving, setSaving] = React.useState(false)
  const [restoring, setRestoring] = React.useState(false)
  const [pickerOpen, setPickerOpen] = React.useState(false)
  const [authorizing, setAuthorizing] = React.useState(false)
  const [errorMsg, setErrorMsg] = React.useState("")
  const requestEpochRef = React.useRef(0)

  const loadSnapshot = React.useCallback(async () => {
    const epoch = requestEpochRef.current + 1
    requestEpochRef.current = epoch
    setLoading(true)
    setErrorMsg("")
    try {
      const next = await platformApi.getManagedWorkspaceRoot()
      if (requestEpochRef.current !== epoch) return
      setSnapshot(next)
      setDraftPath(next.managedWorkspaceRoot ?? "")
    } catch (err) {
      if (requestEpochRef.current !== epoch) return
      setErrorMsg(extractManagedWorkspaceError(err, "加载工作空间根目录配置失败"))
    } finally {
      if (requestEpochRef.current === epoch) {
        setLoading(false)
      }
    }
  }, [])

  React.useEffect(() => {
    void loadSnapshot()
  }, [loadSnapshot, refreshSignal])

  const diskLabel = React.useMemo(
    () => formatDiskSpaceLabel(snapshot?.disk),
    [snapshot?.disk]
  )

  const canSave = canSaveManagedWorkspaceRoot({
    draftPath,
    snapshot,
    loading,
    saving,
    restoring,
  })

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (!canSave) return
    const nextPath = draftPath.trim()
    setSaving(true)
    setErrorMsg("")
    try {
      const updated = await platformApi.updateManagedWorkspaceRoot(nextPath)
      setSnapshot(updated)
      setDraftPath(updated.managedWorkspaceRoot ?? "")
      toast.add({ title: "已保存，新建任务将使用该目录", type: "success" })
      await onSaved?.()
    } catch (err) {
      setErrorMsg(extractManagedWorkspaceError(err, "保存工作空间根目录失败"))
    } finally {
      setSaving(false)
    }
  }

  async function handleResetDefault() {
    if (!snapshot || snapshot.isDefault || loading || saving || restoring) return
    setRestoring(true)
    setErrorMsg("")
    try {
      const updated = await platformApi.updateManagedWorkspaceRoot(null)
      setSnapshot(updated)
      setDraftPath(updated.managedWorkspaceRoot ?? "")
      toast.add({ title: "已恢复默认工作空间根目录", type: "success" })
      await onSaved?.()
    } catch (err) {
      setErrorMsg(extractManagedWorkspaceError(err, "恢复默认失败"))
    } finally {
      setRestoring(false)
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl bg-muted/35 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <HardDriveIcon className="size-4 text-muted-foreground" />
          <h3 className="text-sm font-semibold">默认工作空间根目录</h3>
          {snapshot && (
            <Badge variant={snapshot.isDefault ? "secondary" : "info"}>
              {snapshot.isDefault ? "默认" : "自定义"}
            </Badge>
          )}
        </div>
        {snapshot && !snapshot.isDefault && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={loading || saving || restoring}
            onClick={() => void handleResetDefault()}
          >
            {restoring ? <Spinner className="size-3.5" /> : <RotateCcwIcon className="size-3.5" />}
            恢复默认
          </Button>
        )}
      </div>

      <p className="text-xs text-muted-foreground">
        仅对新建协作群、智能体与对话生效，历史数据保持原位。
      </p>

      {snapshot && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-background/80 px-3 py-2 text-xs">
          <span
            data-i18n-ignore="true"
            className="min-w-0 flex-1 truncate font-mono text-foreground"
            title={snapshot.effectiveRoot}
          >
            {snapshot.effectiveRoot}
          </span>
          {diskLabel && (
            <Badge variant="outline" className="shrink-0 font-mono text-[11px] tabular-nums">
              {diskLabel}
            </Badge>
          )}
        </div>
      )}

      <form onSubmit={handleSave} className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="默认工作空间根目录"
          value={draftPath}
          onChange={(e) => {
            setDraftPath(e.target.value)
            if (errorMsg) setErrorMsg("")
          }}
          placeholder="输入自定义目录（例如 D:/rCodex 或 /mnt/data/rcodex）"
          spellCheck={false}
          autoComplete="off"
          disabled={loading || saving || restoring}
          className="h-8 min-w-52 flex-1 font-mono text-xs"
        />

        <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
          <PopoverTrigger
            render={
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={loading || saving || restoring}
              >
                <FolderOpenIcon className="size-3.5" />
                浏览目录
              </Button>
            }
          />
          <PopoverContent
            align="end"
            className="flex w-[min(28rem,calc(100vw-2rem))] flex-col gap-2.5 p-3"
          >
            {pickerOpen && (
              <WorkspaceDirectoryPicker
                authorizeOnSelect={false}
                initialPath={draftPath.trim() || snapshot?.effectiveRoot || ""}
                onAuthorizingChange={setAuthorizing}
                onSelect={(selected) => {
                  setDraftPath(selected)
                  setErrorMsg("")
                  setPickerOpen(false)
                }}
              />
            )}
          </PopoverContent>
        </Popover>

        <Button
          type="submit"
          size="sm"
          disabled={!canSave || authorizing || restoring}
        >
          {saving && <Spinner className="size-3.5" />}
          保存
        </Button>
      </form>

      {errorMsg && (
        <p role="alert" className="text-xs text-destructive">
          {errorMsg}
        </p>
      )}
    </div>
  )
}
