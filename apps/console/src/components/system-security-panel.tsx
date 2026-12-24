import { LocalTelemetrySetting } from "./local-telemetry-setting"
import { localAppScope, setLocalAppOpenEnabled } from "@/lib/local-app-open-state"
import * as React from "react"
import { FolderIcon, FolderPlusIcon, PlusIcon, RefreshCwIcon, ShieldCheckIcon } from "lucide-react"
import { ApprovalRulesSection } from "@/components/approval-rules-panel"
import { SystemManagedWorkspaceCard } from "@/components/system-managed-workspace-card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { platformApi, type ApprovalRuleItem } from "@/lib/platform-api"
import { GatewayApiError } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"

interface SystemSecurityPanelProps {
  refreshSignal?: number
}

/**
 * 系统管理「安全与权限」面板：
 * - 工作区授权根目录管理
 * - 全局自动放行规则管理
 * 页内刷新仅拉取根目录与规则接口，避免触发无关全量请求。
 */
export function SystemSecurityPanel({ refreshSignal = 0 }: SystemSecurityPanelProps) {
  const [roots, setRoots] = React.useState<string[]>([])
  const [newRoot, setNewRoot] = React.useState("")
  const [addingRoot, setAddingRoot] = React.useState(false)
  const [rules, setRules] = React.useState<ApprovalRuleItem[]>([])
  const [loading, setLoading] = React.useState(true)
  const [cardRefreshNonce, setCardRefreshNonce] = React.useState(0)
  const [allowLocalAppOpen, setAllowLocalAppOpen] = React.useState(false)
  const [savingLocalAppOpen, setSavingLocalAppOpen] = React.useState(false)
  const [localAppOpenAvailable, setLocalAppOpenAvailable] = React.useState(true)
  const [localAppOpenHint, setLocalAppOpenHint] = React.useState("")
  const { t } = useI18n()

  const loadSecurity = React.useCallback(async () => {
    const current = localAppScope()
    if (!current()) {
      setLocalAppOpenAvailable(false)
      setLocalAppOpenHint(t("当前连接的是远程 Gateway，本机默认应用只能由本机直连 Gateway 使用。"))
    }
    setLoading(true)
    try {
      const [rootsResp, approvalsResp, localAppResp] = await Promise.all([
        platformApi.getFilesystemRoots().catch(() => null),
        platformApi.getGlobalApprovals().catch(() => ({ rules: [] })),
        current() ? platformApi.getLocalAppOpenSettings().catch((error) => {
          if (error instanceof GatewayApiError && error.status === 403) {
            if (current()) setLocalAppOpenEnabled(false, true)
            setLocalAppOpenAvailable(false)
            setLocalAppOpenHint(t("当前连接的是远程 Gateway，本机默认应用只能由本机直连 Gateway 使用。"))
          }
          return null
        }) : null,
      ])
      const rootList =
        rootsResp?.roots || rootsResp?.allowedRoots || rootsResp?.configuredRoots || []
      setRoots(Array.isArray(rootList) ? rootList : [])
      setRules(Array.isArray(approvalsResp.rules) ? approvalsResp.rules : [])
      if (localAppResp && current()) {
        setLocalAppOpenEnabled(localAppResp.allowLocalAppOpen)
        setLocalAppOpenAvailable(true)
        setLocalAppOpenHint("")
        setAllowLocalAppOpen(Boolean(localAppResp.allowLocalAppOpen))
      }
    } finally {
      setLoading(false)
    }
  }, [t])

  async function handleLocalAppOpenChange(enabled: boolean) {
    if (savingLocalAppOpen) return
    const current = localAppScope()
    const previous = allowLocalAppOpen
    setAllowLocalAppOpen(enabled)
    setSavingLocalAppOpen(true)
    try {
      const result = await platformApi.updateLocalAppOpenSettings(enabled)
      if (!current()) return
      setLocalAppOpenEnabled(result.allowLocalAppOpen)
      setAllowLocalAppOpen(result.allowLocalAppOpen)
      toast.add({ title: enabled ? "已允许本机默认应用打开文件" : "已关闭本机默认应用打开文件", type: "success" })
    } catch (err) {
      setAllowLocalAppOpen(previous)
      toast.add({ title: "保存安全设置失败", description: err instanceof Error ? err.message : "请稍后重试", type: "error" })
    } finally { setSavingLocalAppOpen(false) }
  }

  React.useEffect(() => {
    void loadSecurity()
  }, [loadSecurity, refreshSignal])

  async function handleAddRoot(e: React.FormEvent) {
    e.preventDefault()
    if (!newRoot.trim() || addingRoot) return
    setAddingRoot(true)
    try {
      await platformApi.addFilesystemRoot(newRoot.trim())
      setNewRoot("")
      toast.add({ title: "已添加工作区授权根目录", type: "success" })
      await loadSecurity()
    } catch (err) {
      toast.add({
        title: "添加目录失败",
        description: err instanceof Error ? err.message : "请确认绝对路径存在且可读",
        type: "error",
      })
    } finally {
      setAddingRoot(false)
    }
  }

  function handleRulesRemoved(removedIds: string[]) {
    if (removedIds.length === 0) return
    const removedSet = new Set(removedIds)
    setRules((prev) => prev.filter((r) => !removedSet.has(r.id)))
  }

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6 pb-8">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">安全与权限</h2>
        <Button
          size="sm"
          variant="ghost"
          disabled={loading}
          onClick={() => {
            setCardRefreshNonce((n) => n + 1)
            void loadSecurity()
          }}
        >
          <RefreshCwIcon className="size-3.5" />
          刷新
        </Button>
      </div>

      <SystemManagedWorkspaceCard
        refreshSignal={refreshSignal + cardRefreshNonce}
        onSaved={loadSecurity}
      />

      <div className="flex items-start justify-between gap-4 rounded-xl bg-muted/35 p-5">
        <div className="flex min-w-0 gap-3">
          <ShieldCheckIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <h3 className="text-sm font-semibold">允许本机默认应用打开文件</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              开启后，直接连接本机 Gateway 时可用系统默认应用打开文件；远程连接不会在远端启动应用。
            </p>
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <Switch checked={allowLocalAppOpen} disabled={loading || savingLocalAppOpen || !localAppOpenAvailable} onCheckedChange={handleLocalAppOpenChange} aria-label="允许本机默认应用打开文件" />
          {localAppOpenHint && <span data-i18n-ignore="true" className="max-w-56 text-right text-[11px] text-muted-foreground">{localAppOpenHint}</span>}
        </div>
      </div>

      <LocalTelemetrySetting refreshSignal={refreshSignal + cardRefreshNonce} />

      {/* 工作区授权根目录 */}
      <div className="flex flex-col gap-3 rounded-xl bg-muted/35 p-5">
        <div className="flex items-center gap-2">
          <FolderPlusIcon className="size-4 text-muted-foreground" />
          <h3 className="text-sm font-semibold">工作区授权根目录（{roots.length}）</h3>
        </div>
        <p className="text-xs text-muted-foreground">
          仅允许会话、文件浏览和智能体访问以下绝对目录及其子目录。
        </p>

        <div className="flex flex-col gap-1.5">
          {roots.map((r) => (
            <div
              key={r}
              className="flex items-center gap-2 rounded-lg bg-background/80 px-3 py-2 font-mono text-xs"
            >
              <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">{r}</span>
            </div>
          ))}
        </div>

        <form onSubmit={handleAddRoot} className="flex flex-wrap items-center gap-2">
          <Input
            value={newRoot}
            onChange={(e) => setNewRoot(e.target.value)}
            placeholder="输入新的绝对目录路径（例如 /data/projects）"
            className="h-8 min-w-52 flex-1 font-mono text-xs"
          />
          <Button type="submit" size="sm" variant="secondary" disabled={addingRoot || !newRoot.trim()}>
            {addingRoot ? <Spinner className="size-3.5" /> : <PlusIcon className="size-3.5" />}
            添加目录
          </Button>
        </form>
      </div>

      {/* 已保存的自动放行规则 */}
      <ApprovalRulesSection
        rules={rules}
        loading={loading}
        onRulesRemoved={handleRulesRemoved}
        onRefresh={loadSecurity}
      />
    </div>
  )
}
