import * as React from "react"
import {
  CheckIcon,
  ExternalLinkIcon,
  LogInIcon,
  LogOutIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react"
import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import {
  platformApi,
  type DevecoAccountState,
  type ProviderConfigItem,
} from "@/lib/platform-api"
import { cn } from "@/lib/utils"

/**
 * DevEco Code 华为账号面板。
 * 授权页由 Gateway 生成，本机浏览器打开后回调会自动完成；远程场景可粘贴回调链接。
 */
export function DevecoAccountPanel({ provider }: { provider: ProviderConfigItem }) {
  const [account, setAccount] = React.useState<DevecoAccountState | null>(null)
  const [statusText, setStatusText] = React.useState("使用华为账号登录 DevEco Code。")
  const [pending, setPending] = React.useState<{ loginId: string; verificationUrl: string } | null>(null)
  const [codeInput, setCodeInput] = React.useState("")
  const [pendingError, setPendingError] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [logoutConfirmOpen, setLogoutConfirmOpen] = React.useState(false)
  const pollRef = React.useRef<number | null>(null)
  const disabled = !provider.enabled

  const stopPolling = React.useCallback(() => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current)
      pollRef.current = null
    }
  }, [])

  const applyPending = React.useCallback((raw?: DevecoAccountState["pendingLogin"]) => {
    if (!raw?.loginId || !raw?.verificationUrl) {
      setPending(null)
      setCodeInput("")
      return false
    }
    try {
      const parsed = new URL(raw.verificationUrl)
      // 只接受华为 DevEco 官方授权页，避免把任意链接渲染成登录入口
      if (parsed.protocol !== "https:" || parsed.hostname !== "cn.devecostudio.huawei.com") return false
      setPending({ loginId: raw.loginId, verificationUrl: parsed.href })
      return true
    } catch {
      return false
    }
  }, [])

  const applySnapshot = React.useCallback(
    (next: DevecoAccountState) => {
      setAccount(next)
      if (next.installed === false) {
        setStatusText("尚未安装 DevEco Code CLI，请先安装后再登录。")
      } else if (next.loggedIn) {
        const parts = [
          "DevEco Code 已登录",
          next.userName?.trim(),
          next.version?.trim() ? `v${next.version.trim()}` : "",
        ].filter(Boolean)
        setStatusText(parts.join(" · "))
      } else {
        setStatusText("尚未登录 DevEco Code")
      }
      applyPending(next.pendingLogin)
    },
    [applyPending]
  )

  const readAccount = React.useCallback(
    async (forceRefresh = false) => {
      if (disabled) {
        setStatusText("DevEco Code 未启用，请先开启上方开关后再登录。")
        return
      }
      try {
        const next = await platformApi.getDevecoAccount(provider.id, forceRefresh)
        applySnapshot(next)
      } catch (err) {
        setStatusText(err instanceof Error ? err.message : "暂时无法读取登录状态，请重试。")
      }
    },
    [provider.id, disabled, applySnapshot]
  )

  React.useEffect(() => {
    setPending(null)
    setCodeInput("")
    stopPolling()
    void readAccount(false)
    return stopPolling
  }, [readAccount, stopPolling])

  const installed = account?.installed !== false
  const loggedIn = account?.loggedIn === true

  async function handleStartLogin() {
    if (busy || disabled || !installed || pending) return
    setBusy(true)
    setPendingError("")
    try {
      const res = await platformApi.startDevecoLogin(provider.id)
      if (!applyPending({ ...res })) throw new Error("授权地址校验失败")
      setStatusText("授权链接已生成，请在浏览器完成华为账号登录。")
      // 本机浏览器回调会由 Gateway 自动完成，这里轮询刷新登录状态
      const deadline = Date.now() + 10 * 60 * 1000
      stopPolling()
      pollRef.current = window.setInterval(() => {
        if (Date.now() > deadline) {
          stopPolling()
          return
        }
        void readAccount(false)
      }, 3000)
    } catch (err) {
      setStatusText(err instanceof Error ? err.message : "无法发起授权登录，请稍后重试。")
    } finally {
      setBusy(false)
    }
  }

  async function handleSubmit() {
    if (busy || disabled || !pending) return
    const code = codeInput.trim()
    if (!code) {
      setStatusText("请粘贴浏览器地址栏中的完整回调链接。")
      return
    }
    setBusy(true)
    try {
      await platformApi.submitDevecoLogin(provider.id, pending.loginId, code)
      setPending(null)
      setCodeInput("")
      stopPolling()
      toast.add({ title: "DevEco Code 已登录", type: "success" })
      await readAccount(true)
    } catch (err) {
      const message = err instanceof Error ? err.message : "授权校验失败，请重新发起授权。"
      setPendingError(message)
      setStatusText(message)
      toast.add({ title: "DevEco Code 授权未完成", description: message, type: "error" })
    } finally {
      setBusy(false)
    }
  }

  async function handleCancel() {
    if (!pending || busy) return
    setBusy(true)
    try {
      await platformApi.cancelDevecoLogin(provider.id, pending.loginId)
      setPending(null)
      setPendingError("")
      setCodeInput("")
      stopPolling()
      setStatusText(loggedIn ? "DevEco Code 已登录" : "已取消授权。")
    } catch (err) {
      setStatusText(err instanceof Error ? err.message : "取消授权失败")
    } finally {
      setBusy(false)
    }
  }

  async function handleLogout() {
    if (busy || !loggedIn) return
    setBusy(true)
    try {
      await platformApi.logoutDevecoAccount(provider.id)
      setLogoutConfirmOpen(false)
      stopPolling()
      setPending(null)
      toast.add({ title: "已退出 DevEco Code 登录", type: "info" })
      await readAccount(true)
    } catch (err) {
      setLogoutConfirmOpen(false)
      setStatusText(err instanceof Error ? err.message : "退出登录失败，请稍后重试。")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl bg-muted/35 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold">DevEco Code 账号</span>
          <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground tabular-nums">
            <span
              aria-hidden="true"
              className={cn("size-1.5 rounded-full", loggedIn ? "bg-success" : "bg-muted-foreground/35")}
            />
            <span>{loggedIn ? account?.userName || "已登录" : "未登录"}</span>
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {!pending && !loggedIn && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy || disabled || !installed}
              onClick={() => void handleStartLogin()}
              className="h-6.5 bg-card px-2 text-[11.5px]"
            >
              <LogInIcon className="size-3" />
              <span>登录华为账号</span>
            </Button>
          )}
          {!pending && loggedIn && (
            <>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={busy || disabled}
                onClick={() => void handleStartLogin()}
                className="h-6.5 bg-card px-2 text-[11.5px]"
              >
                <LogInIcon className="size-3" />
                <span>重新登录</span>
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={busy || disabled}
                onClick={() => setLogoutConfirmOpen(true)}
                className="h-6.5 px-2 text-[11.5px] text-muted-foreground hover:text-foreground"
              >
                <LogOutIcon className="size-3" />
                <span>退出登录</span>
              </Button>
            </>
          )}
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={() => void readAccount(true)}
            className="h-6.5 px-2 text-[11.5px] text-muted-foreground hover:text-foreground"
          >
            <RefreshCwIcon className="size-3" />
            <span>刷新状态</span>
          </Button>
        </div>
      </div>

      <p className="text-xs text-muted-foreground">{statusText}</p>

      {pending && (
        <div className="flex flex-col gap-2.5 rounded-lg border border-border/70 bg-background/85 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11.5px] font-medium text-foreground">正在授权 DevEco Code</span>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={busy}
                onClick={() => void handleCancel()}
                className="h-6 px-2 text-[11px] text-muted-foreground"
              >
                <XIcon className="size-3" />
                <span>取消</span>
              </Button>
            </div>
          </div>
          <a
            className="inline-flex items-center gap-1 self-start text-[11.5px] text-primary underline-offset-2 hover:underline"
            href={pending.verificationUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            <ExternalLinkIcon className="size-3" />
            <span>打开华为账号授权页面</span>
          </a>
          <p className="text-[11px] text-muted-foreground">
            本机浏览器完成登录后会自动回填；若回调页面打不开，请复制地址栏里的完整链接粘贴到下方提交。
          </p>
          {pendingError && (
            <p className="rounded-md bg-destructive/10 px-2 py-1.5 text-[11px] text-destructive">
              {pendingError}
            </p>
          )}
          <div className="flex items-center gap-2">
            <Input
              value={codeInput}
              disabled={busy}
              placeholder="粘贴回调链接（含 tempToken）"
              onChange={(event) => setCodeInput(event.target.value)}
              className="h-8 text-[11.5px]"
            />
            <Button
              type="button"
              size="xs"
              disabled={busy}
              onClick={() => void handleSubmit()}
              className="h-8 px-2.5 text-[11.5px]"
            >
              {busy ? <Spinner className="size-3" /> : <CheckIcon className="size-3" />}
              <span>提交</span>
            </Button>
          </div>
        </div>
      )}

      {loggedIn && (
        <p className="text-[11px] text-muted-foreground">
          access token 每 30 分钟自动续期；会话
          {account?.sessionExpiresAt
            ? `有效期至 ${new Date(account.sessionExpiresAt).toLocaleString()}，过期后需重新授权`
            : "长期有效，仅在华为侧失效时需重新授权"}
        </p>
      )}

      <ConfirmAlertDialog
        open={logoutConfirmOpen}
        onOpenChange={(open) => {
          if (!open && !busy) setLogoutConfirmOpen(false)
        }}
        title="退出 DevEco Code 登录"
        description="退出后将清理本机保存的华为账号凭据，需要重新授权才能继续使用 DevEco Code。"
        confirmLabel="退出登录"
        pending={busy}
        onConfirm={() => void handleLogout()}
      />
    </div>
  )
}
