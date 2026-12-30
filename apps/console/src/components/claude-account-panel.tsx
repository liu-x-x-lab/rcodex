import * as React from "react"
import {
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  LogInIcon,
  LogOutIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react"
import { notifyClaudeAccountChanged } from "@/components/claude-auth-label"
import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { copyTextToClipboard } from "@/lib/clipboard-files"
import {
  platformApi,
  type ClaudeAccountState,
  type ProviderConfigItem,
} from "@/lib/platform-api"
import { resetQuotaSummary } from "@/lib/use-quota-summary"
import { cn } from "@/lib/utils"

const PENDING_POLL_MS = 5000

/** Claude Code 账号面板：授权由 Gateway 所在机器上的 Claude Code 完成，这里只负责打开链接和回填授权码。 */
export function ClaudeAccountPanel({
  provider,
}: {
  provider: ProviderConfigItem
}) {
  const [account, setAccount] = React.useState<ClaudeAccountState | null>(null)
  const [errorText, setErrorText] = React.useState("")
  const [code, setCode] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [logoutOpen, setLogoutOpen] = React.useState(false)
  const enabled = provider.enabled !== false
  const pending = account?.pendingLogin
  const pendingId = pending?.loginId
  const loggedIn = account?.loggedIn === true

  const customEndpoint = Boolean(provider.baseUrl?.trim())
  const active = React.useRef(false)
  const submitting = React.useRef(false)
  const revision = React.useRef(0)
  const previousAuth = React.useRef<{
    providerId: string
    loggedIn: boolean
    email: string
  } | null>(null)

  // 抽屉按配置版本重新挂载。提交立即使在途查询失效，不等 React 下一次渲染。
  React.useEffect(() => {
    active.current = true
    previousAuth.current = null
    setAccount(null)
    // 保留计数器引用，卸载时使最新请求失效，不能用挂载时的序号覆盖后续提交。
    const requestRevision = revision
    const id = ++requestRevision.current
    if (enabled) {
      platformApi.getClaudeAccount(provider.id).then(
        (next) => id === requestRevision.current && setAccount(next),
        (err: unknown) => {
          if (id === requestRevision.current) {
            setErrorText(
              err instanceof Error
                ? err.message
                : "暂时无法读取登录状态，请重试。"
            )
          }
        }
      )
    }
    return () => {
      active.current = false
      requestRevision.current++
    }
  }, [provider.id, enabled])

  React.useEffect(() => {
    if (loggedIn || account?.loggedIn === false) notifyClaudeAccountChanged()
  }, [loggedIn, account?.loggedIn, account?.email, pendingId])

  React.useEffect(() => {
    if (!account) return
    const nextAuth = {
      providerId: provider.id,
      loggedIn,
      email: account.email?.trim() ?? "",
    }
    const prevAuth = previousAuth.current
    previousAuth.current = nextAuth
    // 打开面板首次读到账号状态不重置额度，仅在已取到基线且登录态或邮箱真正变化时触发。
    if (!prevAuth || prevAuth.providerId !== nextAuth.providerId) return
    if (
      prevAuth.loggedIn !== nextAuth.loggedIn ||
      prevAuth.email !== nextAuth.email
    ) {
      resetQuotaSummary(provider.id)
    }
  }, [account, loggedIn, provider.id])

  React.useEffect(() => setCode(""), [pendingId])

  React.useEffect(() => {
    if (!pendingId || busy || !enabled) return
    let polling = false
    let disposed = false
    const id = revision.current
    const timer = window.setInterval(async () => {
      if (polling || disposed || id !== revision.current) return
      polling = true
      try {
        const next = await platformApi.getClaudeAccount(provider.id)
        if (!disposed && id === revision.current) setAccount(next)
      } catch {
        // 单次查询失败保留授权码，下次轮询重试。
      } finally {
        polling = false
      }
    }, PENDING_POLL_MS)
    return () => {
      disposed = true
      window.clearInterval(timer)
    }
  }, [pendingId, busy, provider.id, enabled])

  async function run(
    action: () => Promise<ClaudeAccountState>,
    fallback: string,
    success?: string
  ) {
    if (submitting.current || !enabled) return
    submitting.current = true
    const id = ++revision.current
    setBusy(true)
    setErrorText("")
    try {
      const next = await action()
      if (id !== revision.current) return
      setAccount(next)
      if (success) toast.add({ title: success, type: "success" })
    } catch (err) {
      if (id === revision.current)
        setErrorText(err instanceof Error ? err.message : fallback)
    } finally {
      if (id === revision.current) {
        submitting.current = false
        setBusy(false)
        setLogoutOpen(false)
      }
    }
  }

  const refresh = () =>
    run(
      () => platformApi.getClaudeAccount(provider.id, true),
      "暂时无法读取登录状态，请重试。"
    )

  const startLogin = () =>
    run(
      async () => ({
        ...account,
        pendingLogin: await platformApi.startClaudeLogin(provider.id),
      }),
      "无法发起授权登录，请稍后重试。"
    )

  const submitCode = () => {
    if (!pendingId || !code.trim()) return
    return run(async () => {
      try {
        const next = await platformApi.submitClaudeLogin(
          provider.id,
          pendingId,
          code.trim()
        )
        if (active.current && next.loggedIn)
          toast.add({ title: "Claude 已登录", type: "success" })
        return next
      } catch (err) {
        // 本地格式校验失败时会话可能仍有效，保留输入；CLI 退出后清除失效授权。
        if (active.current) {
          const next = await platformApi
            .getClaudeAccount(provider.id)
            .catch(() => null)
          if (active.current && next) setAccount(next)
        }
        throw err
      }
    }, "授权校验失败，请重新发起授权。")
  }

  const cancelLogin = () =>
    run(async () => {
      await platformApi.cancelClaudeLogin(provider.id, pendingId)
      return { ...account, pendingLogin: null }
    }, "取消授权失败")

  const logout = () =>
    run(
      () => platformApi.logoutClaudeAccount(provider.id),
      "退出登录失败，请稍后重试。",
      "已退出 Claude 登录"
    )

  async function copyLink() {
    if (!pending) return
    try {
      await copyTextToClipboard(pending.verificationUrl)
      if (active.current) toast.add({ title: "已复制", type: "success" })
    } catch {
      if (active.current)
        toast.add({ title: "复制失败，请手动复制", type: "error" })
    }
  }

  const identity = [
    account?.email,
    account?.organization,
    account?.subscriptionType,
  ]
    .filter(Boolean)
    .join(" · ")

  return (
    <div className="flex flex-col gap-3 rounded-xl bg-muted/35 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold">Claude 账号（OAuth）</span>
          {account && (
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 rounded-full",
                  loggedIn ? "bg-success" : "bg-muted-foreground/35"
                )}
              />
              <span>{loggedIn ? "OAuth 已登录" : "OAuth 未登录"}</span>
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {!pending && (
            <Button
              type="button"
              size="xs"
              variant="secondary"
              disabled={
                busy ||
                !enabled ||
                customEndpoint ||
                !account ||
                account.installed === false
              }
              onClick={() => void startLogin()}
            >
              {busy ? (
                <Spinner className="size-3" />
              ) : (
                <LogInIcon className="size-3" />
              )}
              <span>{loggedIn ? "重新登录" : "登录 Claude 账号"}</span>
            </Button>
          )}
          {!pending && loggedIn && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={busy || !enabled}
              onClick={() => setLogoutOpen(true)}
            >
              <LogOutIcon className="size-3" />
              <span>退出登录</span>
            </Button>
          )}
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={busy || !enabled}
            onClick={() => void refresh()}
          >
            <RefreshCwIcon className="size-3" />
            <span>刷新状态</span>
          </Button>
        </div>
      </div>

      {!enabled && (
        <p className="text-xs text-muted-foreground">
          Claude Code 未启用，请先启用并保存后再登录。
        </p>
      )}
      {enabled && customEndpoint && (
        <p className="text-xs text-muted-foreground">
          当前配置了自定义 Base URL，请清空并保存后再登录 Claude 账号。
        </p>
      )}
      {account?.installed === false && (
        <p className="text-xs text-muted-foreground">
          尚未安装 Claude Code，请先安装后再登录。
        </p>
      )}
      {loggedIn && identity && (
        <p className="text-xs break-all text-muted-foreground">{identity}</p>
      )}
      {account?.apiKeyConfigured && (
        <p className="text-xs text-muted-foreground">
          已保存 API Key，会话会优先使用它。清除 API Key 并保存后才会使用 Claude
          账号。
        </p>
      )}
      {errorText && (
        <p role="alert" className="text-xs text-destructive">
          {errorText}
        </p>
      )}

      {pending && (
        <div className="flex min-w-0 flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <a
              className="inline-flex items-center gap-1 text-xs text-primary underline-offset-2 hover:underline"
              href={pending.verificationUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <ExternalLinkIcon className="size-3" />
              <span>打开 Claude 授权页面</span>
            </a>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => void copyLink()}
            >
              <CopyIcon className="size-3" />
              <span>复制链接</span>
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={() => void cancelLogin()}
            >
              <XIcon className="size-3" />
              <span>取消</span>
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            授权完成后，将页面显示的授权码粘贴到下方。
          </p>
          <div className="flex items-center gap-2">
            <Input
              value={code}
              disabled={busy}
              autoComplete="off"
              aria-label="Claude 授权码"
              placeholder="粘贴授权码"
              onChange={(event) => setCode(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing)
                  return
                // 面板位于抽屉的保存表单内，不能嵌套表单，也不能让回车触发保存并关闭抽屉。
                event.preventDefault()
                if (code.trim()) void submitCode()
              }}
              className="h-8 min-w-0 text-xs"
            />
            <Button
              type="button"
              size="xs"
              disabled={busy || !code.trim()}
              onClick={() => void submitCode()}
              className="h-8"
            >
              {busy ? (
                <Spinner className="size-3" />
              ) : (
                <CheckIcon className="size-3" />
              )}
              <span>提交</span>
            </Button>
          </div>
        </div>
      )}

      <ConfirmAlertDialog
        open={logoutOpen}
        onOpenChange={(open) => {
          if (!open && !busy) setLogoutOpen(false)
        }}
        title="退出 Claude 登录"
        description="Gateway 所在电脑上使用同一 Claude 主目录的终端也会一并退出登录。"
        confirmLabel="退出登录"
        pending={busy}
        onConfirm={() => void logout()}
      />
    </div>
  )
}
