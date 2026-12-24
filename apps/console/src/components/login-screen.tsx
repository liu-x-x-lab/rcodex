import * as React from "react"
import {
  AlertCircleIcon,
  CheckIcon,
  Clock3Icon,
  CopyIcon,
  EyeIcon,
  EyeOffIcon,
  LanguagesIcon,
  MoonIcon,
  RefreshCwIcon,
  SunIcon,
  TerminalIcon,
} from "lucide-react"
import { LoginBrandShowcase } from "@/components/login-brand-showcase"
import { Button } from "@/components/ui/button"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { setGlobalAccountProfile } from "@/lib/account-profile-state"
import { copyTextToClipboard } from "@/lib/clipboard-files"
import {
  GatewayApiError,
  gatewayApi,
  safeSvgToDataUrl,
  saveStoredToken,
  type CaptchaChallenge,
} from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import { useTheme } from "@/lib/theme"
import { extractAccessToken } from "@/lib/token-input"
import { cn } from "@/lib/utils"

type LoginMode = "token" | "password"

function readRetryAfterSec(err: unknown): number {
  if (!(err instanceof GatewayApiError) || err.status !== 429) return 0
  const raw = err.details?.retryAfterSec
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return Math.ceil(raw)
  }
  return 60
}

/** App 同源 r-Branch 标志（64×64 网格，暖纸/深炭底 + 朱红点）。 */
function BrandBranchMark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
      <path
        d="M20 49V28A12 12 0 0 1 32 16H44"
        stroke="currentColor"
        strokeWidth="8.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="40" cy="40" r="7.2" className="fill-[#D95D39] dark:fill-[#F06440]" />
    </svg>
  )
}

/**
 * Console V2 双栏登录页：
 * - 左侧（58%，窄屏置顶）：LoginBrandShowcase 极简版画舞台；
 * - 右侧（42%）：Token 优先单焦点认证工作区，账号密码+算术验证码惰性折叠兼容。
 */
export function LoginScreen({
  onSuccess,
  verifyingHash = false,
  initialError = "",
  initialCooldownSec = 0,
}: {
  onSuccess: () => void
  verifyingHash?: boolean
  initialError?: string
  initialCooldownSec?: number
}) {
  const { isEnglish, toggleLocale } = useI18n()
  const { resolved, cycleMode } = useTheme()

  const [mode, setMode] = React.useState<LoginMode>("token")
  const [cliOpen, setCliOpen] = React.useState(false)
  const [cliCopied, setCliCopied] = React.useState(false)
  const [tokenInput, setTokenInput] = React.useState("")
  const [showToken, setShowToken] = React.useState(false)
  const [extractedVisible, setExtractedVisible] = React.useState(false)

  const [username, setUsername] = React.useState("")
  const [password, setPassword] = React.useState("")
  const [showPassword, setShowPassword] = React.useState(false)
  const [captcha, setCaptcha] = React.useState<CaptchaChallenge | null>(null)
  const [captchaAnswer, setCaptchaAnswer] = React.useState("")
  const [loadingCaptcha, setLoadingCaptcha] = React.useState(false)

  const [submitting, setSubmitting] = React.useState(false)
  const [error, setError] = React.useState(initialError)
  const [cooldownSec, setCooldownSec] = React.useState(initialCooldownSec)

  const tokenInputRef = React.useRef<HTMLInputElement | null>(null)
  const captchaLoadedRef = React.useRef(false)
  const extractTimerRef = React.useRef<number | null>(null)
  const copyTimerRef = React.useRef<number | null>(null)

  React.useEffect(() => {
    if (initialError) setError(initialError)
  }, [initialError])

  React.useEffect(() => {
    if (initialCooldownSec > 0) setCooldownSec(initialCooldownSec)
  }, [initialCooldownSec])

  const coolingDown = cooldownSec > 0
  React.useEffect(() => {
    if (!coolingDown) return
    const timer = window.setInterval(() => {
      setCooldownSec((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [coolingDown])

  React.useEffect(() => {
    return () => {
      if (extractTimerRef.current !== null) window.clearTimeout(extractTimerRef.current)
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  const refreshCaptcha = React.useCallback(async () => {
    setLoadingCaptcha(true)
    try {
      const next = await gatewayApi.captcha()
      captchaLoadedRef.current = true
      setCaptcha(next)
      setCaptchaAnswer("")
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载验证码失败")
    } finally {
      setLoadingCaptcha(false)
    }
  }, [])

  // 仅当用户主动切至密码模式时才首次加载算术验证码（默认首屏 0 请求）。
  React.useEffect(() => {
    if (!verifyingHash && mode === "password" && !captchaLoadedRef.current) {
      void refreshCaptcha()
    }
  }, [mode, verifyingHash, refreshCaptcha])

  function showExtractedFlash() {
    setExtractedVisible(true)
    if (extractTimerRef.current !== null) window.clearTimeout(extractTimerRef.current)
    extractTimerRef.current = window.setTimeout(() => {
      setExtractedVisible(false)
    }, 2500)
  }

  function handleTokenPaste(e: React.ClipboardEvent<HTMLInputElement>) {
    const pasted = e.clipboardData?.getData("text") ?? ""
    if (!pasted) return
    const parsed = extractAccessToken(pasted)
    if (parsed.extracted) {
      e.preventDefault()
      setTokenInput(parsed.token)
      setError("")
      showExtractedFlash()
    }
  }

  async function handleCopyCliCommand() {
    try {
      await copyTextToClipboard("rcodex-gateway token")
      setCliCopied(true)
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => {
        setCliCopied(false)
      }, 1500)
    } catch {
      // 非安全上下文兜底失败时不抛出阻塞界面
    }
  }

  function applyAuthError(err: unknown, fallbackMessage: string, selectTokenOn401 = false) {
    const retryAfter = readRetryAfterSec(err)
    if (retryAfter > 0) {
      setCooldownSec(retryAfter)
      setError("")
      return
    }
    if (err instanceof GatewayApiError && err.status === 401) {
      setError(err.message || fallbackMessage)
      if (selectTokenOn401) {
        window.requestAnimationFrame(() => {
          tokenInputRef.current?.focus()
          tokenInputRef.current?.select()
        })
      }
      return
    }
    if (err instanceof TypeError || /network|fetch|timeout|无法连接/i.test(String(err))) {
      setError("无法连接网关，请检查网络或服务状态")
      return
    }
    setError(err instanceof Error && err.message ? err.message : fallbackMessage)
  }

  async function handleTokenSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (submitting || cooldownSec > 0) return
    const parsed = extractAccessToken(tokenInput)
    if (parsed.token !== tokenInput) {
      setTokenInput(parsed.token)
      if (parsed.extracted) showExtractedFlash()
    }
    if (!parsed.token) {
      tokenInputRef.current?.focus()
      return
    }
    setError("")
    setSubmitting(true)
    try {
      const resp = await gatewayApi.tokenLogin(parsed.token)
      saveStoredToken(resp.token)
      if (resp.profile) {
        setGlobalAccountProfile(resp.profile)
      }
      onSuccess()
    } catch (err) {
      applyAuthError(err, "访问令牌无效，请确认后重试", true)
    } finally {
      setSubmitting(false)
    }
  }

  async function handlePasswordSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (submitting || cooldownSec > 0) return
    if (!captcha?.captchaId) {
      await refreshCaptcha()
      return
    }
    setError("")
    setSubmitting(true)
    try {
      const resp = await gatewayApi.login({
        username: username.trim(),
        password,
        captchaId: captcha.captchaId,
        captchaAnswer: captchaAnswer.trim(),
      })
      saveStoredToken(resp.token)
      if (resp.profile) {
        setGlobalAccountProfile(resp.profile)
      }
      onSuccess()
    } catch (err) {
      applyAuthError(err, "登录失败，请检查账号或验证码")
      if (!(err instanceof GatewayApiError && err.status === 429)) {
        void refreshCaptcha()
      }
    } finally {
      setSubmitting(false)
    }
  }

  const captchaImageUrl = React.useMemo(
    () => safeSvgToDataUrl(captcha?.imageSvg),
    [captcha?.imageSvg]
  )

  const alertBannerText =
    cooldownSec > 0 ? `尝试过于频繁，请 ${cooldownSec} 秒后重试` : error
  const alertIsWarning = cooldownSec > 0

  return (
    <div className="grid min-h-dvh w-full grid-cols-1 bg-card max-[859px]:grid-rows-[auto_minmax(0,1fr)] min-[860px]:h-dvh min-[860px]:min-h-0 min-[860px]:grid-cols-[minmax(0,1.38fr)_minmax(410px,496px)] min-[860px]:grid-rows-[minmax(0,1fr)] min-[860px]:overflow-hidden">
      {/* 左侧（58%，窄屏置顶）：极简版画抽象视觉舞台 */}
      <LoginBrandShowcase />

      {/* 右侧（42%）：单焦点认证工作区 */}
      <section
        aria-label="登录控制台"
        className="flex min-w-0 flex-col justify-between bg-card px-6 py-6 sm:px-10 sm:py-7 min-[860px]:h-full min-[860px]:min-h-0 min-[860px]:overflow-y-auto"
      >
        {/* 顶栏偏好操作：主题/语言切换 */}
        <header className="flex items-center justify-end gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="outline"
            aria-label={resolved === "dark" ? "切换为浅色主题" : "切换为暗色主题"}
            title={resolved === "dark" ? "切换为浅色主题" : "切换为暗色主题"}
            onClick={cycleMode}
            className="h-8 gap-1 rounded-full px-2.5 text-xs text-muted-foreground sm:h-7.5"
          >
            {resolved === "dark" ? (
              <SunIcon className="size-3.5" />
            ) : (
              <MoonIcon className="size-3.5" />
            )}
            <span>{resolved === "dark" ? "浅色" : "暗色"}</span>
          </Button>

          <Button
            type="button"
            size="xs"
            variant="outline"
            data-i18n-ignore="true"
            aria-label={isEnglish ? "Switch to 中文" : "切换为 English"}
            onClick={toggleLocale}
            className="h-8 gap-1 rounded-full px-2.5 text-xs text-muted-foreground sm:h-7.5"
          >
            <LanguagesIcon className="size-3.5" />
            <span>{isEnglish ? "中文" : "EN"}</span>
          </Button>
        </header>

        {/* 中央焦距舞台 */}
        <div className="mx-auto my-auto w-full max-w-[356px] py-6">
          {verifyingHash ? (
            <div className="flex flex-col items-center justify-center gap-5 py-10 text-center">
              <div className="relative grid size-13 place-items-center">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -inset-1.5 rounded-[17px] border border-[#D95D39]/40 motion-safe:animate-ping dark:border-[#F06440]/45"
                />
                <div className="grid size-11 place-items-center rounded-[12px] border border-border bg-[#FAF9F6] text-[#141413] shadow-xs dark:bg-[#222225] dark:text-[#F4F4F2]">
                  <BrandBranchMark size={24} />
                </div>
              </div>
              <div className="inline-flex items-center gap-2 text-sm font-medium text-muted-foreground">
                <Spinner className="size-4" />
                <span>正在验证登录链接…</span>
              </div>
            </div>
          ) : (
            <>
              <div className="mb-6 flex flex-col items-start gap-3.5">
                <div className="grid size-10 place-items-center rounded-[11px] border border-border bg-[#FAF9F6] text-[#141413] shadow-2xs dark:bg-[#222225] dark:text-[#F4F4F2]">
                  <BrandBranchMark size={22} />
                </div>
                <h1 className="text-[22px] leading-tight font-semibold tracking-tight text-foreground">
                  {mode === "token" ? "连接工作台" : "账号密码登录"}
                </h1>
              </div>

              {alertBannerText && (
                <div
                  role="alert"
                  aria-live="polite"
                  className={cn(
                    "mb-4 flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs leading-relaxed",
                    alertIsWarning
                      ? "border-warning-border bg-warning-soft text-warning-foreground"
                      : "border-destructive-border bg-destructive-soft text-destructive-foreground"
                  )}
                >
                  {alertIsWarning ? (
                    <Clock3Icon className="mt-0.5 size-3.5 shrink-0" />
                  ) : (
                    <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" />
                  )}
                  <span className="min-w-0 break-words">{alertBannerText}</span>
                </div>
              )}

              {mode === "token" ? (
                <form onSubmit={handleTokenSubmit} className="flex flex-col gap-4">
                  <div className="relative flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="rc-login-token"
                        className="text-[13px] font-medium text-foreground"
                      >
                        访问令牌
                      </label>
                      <button
                        type="button"
                        onClick={() => setCliOpen((v) => !v)}
                        aria-expanded={cliOpen}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium transition-colors",
                          cliOpen
                            ? "bg-[#F5F4F1] text-foreground dark:bg-[#242427]"
                            : "text-muted-foreground hover:bg-[#F5F4F1] hover:text-foreground dark:hover:bg-[#242427]"
                        )}
                      >
                        <TerminalIcon className="size-3" />
                        <span>获取令牌</span>
                      </button>
                    </div>

                    {cliOpen && (
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-[#F5F4F1] py-1.5 pr-1.5 pl-3 dark:bg-[#222225]">
                        <code
                          data-i18n-ignore="true"
                          className="flex min-w-0 items-center gap-1.5 truncate font-mono text-xs text-foreground"
                        >
                          <span className="font-bold text-[#D95D39] select-none dark:text-[#F06440]">
                            $
                          </span>
                          <span className="truncate">rcodex-gateway token</span>
                        </code>
                        <button
                          type="button"
                          onClick={() => void handleCopyCliCommand()}
                          className={cn(
                            "inline-flex h-6.5 shrink-0 items-center gap-1 rounded-md border px-2 text-[11.5px] font-medium transition-colors",
                            cliCopied
                              ? "border-success-border bg-success-soft text-success-foreground"
                              : "border-border bg-card text-muted-foreground hover:text-foreground"
                          )}
                        >
                          {cliCopied ? (
                            <CheckIcon className="size-3" />
                          ) : (
                            <CopyIcon className="size-3" />
                          )}
                          <span>{cliCopied ? "已复制" : "复制"}</span>
                        </button>
                      </div>
                    )}

                    <div className="relative flex items-center">
                      <Input
                        ref={tokenInputRef}
                        id="rc-login-token"
                        type={showToken ? "text" : "password"}
                        autoFocus
                        autoComplete="off"
                        spellCheck={false}
                        autoCapitalize="off"
                        autoCorrect="off"
                        value={tokenInput}
                        onPaste={handleTokenPaste}
                        onChange={(e) => setTokenInput(e.target.value)}
                        placeholder="粘贴访问令牌或直登链接"
                        className="h-[46px] rounded-xl border-border/80 bg-[#F5F4F1] pr-11 font-mono text-[13px] placeholder:font-sans focus-visible:bg-white dark:bg-[#222225] dark:focus-visible:bg-[#18181A]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowToken((v) => !v)}
                        aria-label={showToken ? "隐藏访问令牌" : "显示访问令牌"}
                        title={showToken ? "隐藏访问令牌" : "显示访问令牌"}
                        className="absolute right-1.5 grid size-9 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        {showToken ? (
                          <EyeOffIcon className="size-4" />
                        ) : (
                          <EyeIcon className="size-4" />
                        )}
                      </button>
                    </div>

                    <span
                      aria-live="polite"
                      className={cn(
                        "pointer-events-none absolute right-0.5 -bottom-5.5 inline-flex items-center gap-1 text-[11.5px] font-medium text-success-foreground transition-all duration-200",
                        extractedVisible ? "translate-y-0 opacity-100" : "-translate-y-0.5 opacity-0"
                      )}
                    >
                      <CheckIcon className="size-3" />
                      <span>已自动提取令牌</span>
                    </span>
                  </div>

                  <Button
                    type="submit"
                    disabled={submitting || !tokenInput.trim() || cooldownSec > 0}
                    className="mt-2 h-[46px] w-full rounded-xl text-sm font-medium"
                  >
                    {submitting && <Spinner data-icon="inline-start" />}
                    <span>
                      {cooldownSec > 0
                        ? `请 ${cooldownSec} 秒后重试`
                        : submitting
                          ? "登录中…"
                          : "登录"}
                    </span>
                  </Button>
                </form>
              ) : (
                <form onSubmit={handlePasswordSubmit} className="flex flex-col gap-4">
                  <FieldGroup>
                    <Field>
                      <FieldLabel htmlFor="rc-login-user">账号</FieldLabel>
                      <Input
                        id="rc-login-user"
                        autoComplete="username"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="输入账号"
                        className="h-[42px] rounded-xl border-border/80 bg-[#F5F4F1] focus-visible:bg-white dark:bg-[#222225] dark:focus-visible:bg-[#18181A]"
                        required
                      />
                    </Field>

                    <Field>
                      <FieldLabel htmlFor="rc-login-pass">密码</FieldLabel>
                      <div className="relative">
                        <Input
                          id="rc-login-pass"
                          type={showPassword ? "text" : "password"}
                          autoComplete="current-password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="输入密码"
                          className="h-[42px] rounded-xl border-border/80 bg-[#F5F4F1] pr-11 focus-visible:bg-white dark:bg-[#222225] dark:focus-visible:bg-[#18181A]"
                          required
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={showPassword ? "隐藏密码" : "显示密码"}
                          title={showPassword ? "隐藏密码" : "显示密码"}
                          className="absolute top-1/2 right-1.5 grid size-9 -translate-y-1/2 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                        >
                          {showPassword ? (
                            <EyeOffIcon className="size-4" />
                          ) : (
                            <EyeIcon className="size-4" />
                          )}
                        </button>
                      </div>
                    </Field>

                    <Field>
                      <FieldLabel htmlFor="rc-login-captcha">算术验证</FieldLabel>
                      <div className="flex items-stretch gap-2">
                        <Input
                          id="rc-login-captcha"
                          inputMode="numeric"
                          autoComplete="off"
                          value={captchaAnswer}
                          onChange={(e) => setCaptchaAnswer(e.target.value)}
                          placeholder="输入结果"
                          className="h-[42px] min-w-0 flex-1 rounded-xl border-border/80 bg-[#F5F4F1] text-base tracking-wide focus-visible:bg-white sm:text-sm dark:bg-[#222225] dark:focus-visible:bg-[#18181A]"
                          required
                        />
                        <button
                          type="button"
                          onClick={() => void refreshCaptcha()}
                          disabled={loadingCaptcha}
                          title="点击刷新验证码"
                          aria-label="点击刷新验证码"
                          className="flex h-[42px] w-[124px] shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-xl border border-border bg-white px-1.5 transition-opacity hover:opacity-90 disabled:cursor-wait dark:border-white/20 dark:bg-[#11151D]"
                        >
                          {loadingCaptcha || !captcha?.imageSvg ? (
                            <RefreshCwIcon className="size-4 animate-spin text-muted-foreground" />
                          ) : captchaImageUrl ? (
                            <img
                              src={captchaImageUrl}
                              alt="算术验证码"
                              className="size-full object-contain contrast-125 select-none dark:invert dark:brightness-125 dark:contrast-150"
                              draggable={false}
                            />
                          ) : (
                            <span className="px-2 text-[11px] text-muted-foreground">
                              点击刷新验证码
                            </span>
                          )}
                        </button>
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          onClick={() => void refreshCaptcha()}
                          disabled={loadingCaptcha}
                          title="刷新验证码"
                          aria-label="刷新验证码"
                          className="size-[42px] shrink-0 rounded-xl border-border/80 bg-[#F5F4F1] dark:bg-[#222225]"
                        >
                          <RefreshCwIcon
                            className={loadingCaptcha ? "size-4 animate-spin" : "size-4"}
                          />
                        </Button>
                      </div>
                    </Field>
                  </FieldGroup>

                  <Button
                    type="submit"
                    disabled={submitting || cooldownSec > 0}
                    className="mt-2 h-[46px] w-full rounded-xl text-sm font-medium"
                  >
                    {submitting && <Spinner data-icon="inline-start" />}
                    <span>
                      {cooldownSec > 0
                        ? `请 ${cooldownSec} 秒后重试`
                        : submitting
                          ? "登录中…"
                          : "登录"}
                    </span>
                  </Button>
                </form>
              )}

              <div className="mt-6 flex justify-center border-t border-border/70 pt-4.5">
                <button
                  type="button"
                  onClick={() => {
                    setError("")
                    setMode((prev) => (prev === "token" ? "password" : "token"))
                  }}
                  className="rounded-lg px-3 py-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-[#F5F4F1] hover:text-foreground dark:hover:bg-[#242427]"
                >
                  {mode === "token" ? "使用账号密码登录" : "使用访问令牌登录"}
                </button>
              </div>
            </>
          )}
        </div>

        <div aria-hidden="true" className="h-3 shrink-0" />
      </section>
    </div>
  )
}
