import * as React from "react"
import {
  ArrowRightIcon,
  EyeOffIcon,
  GlobeIcon,
  KeyRoundIcon,
  Loader2Icon,
  LockIcon,
  XIcon,
} from "lucide-react"
import { ClearBrowserStateControl } from "@/components/computer-use-control-bar"
import { Button } from "@/components/ui/button"
import {
  parseComputerUseInitialUrl,
  type CreateComputerUseRequest,
} from "@/lib/computer-use-api"
import { cn } from "@/lib/utils"

export interface ComputerUseCreateFormProps {
  targetKey?: string
  pending: boolean
  isTaskBot?: boolean
  persistentProfileSupported?: boolean
  onSubmit(
    input: Pick<CreateComputerUseRequest, "mode" | "initialUrl" | "incognito">
  ): void
  onClearBrowserState?: () => Promise<void>
}

/** 现代浏览器起始页：居中胶囊地址栏（自动补全协议）+ 智能体登录态切换与清空。 */
export function ComputerUseCreateForm({
  targetKey,
  pending,
  isTaskBot = false,
  persistentProfileSupported = true,
  onSubmit,
  onClearBrowserState,
}: ComputerUseCreateFormProps) {
  const [initialUrl, setInitialUrl] = React.useState("")
  const [urlError, setUrlError] = React.useState("")
  const [incognito, setIncognito] = React.useState(false)

  React.useEffect(() => {
    setInitialUrl("")
    setUrlError("")
    setIncognito(false)
  }, [targetKey])

  const trimmedUrl = initialUrl.trim()
  const previewParsed = React.useMemo(
    () => (trimmedUrl ? parseComputerUseInitialUrl(trimmedUrl) : null),
    [trimmedUrl]
  )
  const isSecureUrl = Boolean(
    previewParsed?.valid && previewParsed.initialUrl?.startsWith("https://")
  )

  return (
    <form
      noValidate
      className="flex min-h-full flex-1 flex-col items-center justify-center px-6 pt-8 pb-[10vh]"
      aria-busy={pending}
      onSubmit={(event) => {
        event.preventDefault()
        if (pending) return
        const parsed = parseComputerUseInitialUrl(initialUrl)
        if (!parsed.valid) {
          setUrlError("请输入有效的网址，例如 github.com")
          return
        }
        setUrlError("")
        onSubmit({
          mode: "manual",
          ...(parsed.initialUrl ? { initialUrl: parsed.initialUrl } : {}),
          ...(isTaskBot && incognito ? { incognito: true } : {}),
        })
      }}
    >
      <div className="flex w-full max-w-[392px] flex-col items-center">
        <div className="mb-6 flex flex-col items-center gap-3">
          <div className="flex size-11 items-center justify-center rounded-2xl border border-border/70 bg-card shadow-xs">
            <GlobeIcon className="size-5 text-foreground/80" />
          </div>
          <h3 className="text-[15px] font-semibold tracking-tight text-foreground">
            打开浏览器
          </h3>
        </div>

        <div
          className={cn(
            "group flex h-11 w-full items-center gap-2 rounded-full border border-border bg-card pr-1.5 pl-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-[border-color,box-shadow] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/20 dark:border-input dark:bg-card/90",
            urlError &&
              "border-destructive focus-within:border-destructive focus-within:ring-destructive/20"
          )}
        >
          {isSecureUrl ? (
            <LockIcon
              aria-hidden="true"
              className="size-4 shrink-0 text-foreground/70"
            />
          ) : (
            <GlobeIcon
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground/75"
            />
          )}
          <input
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={2048}
            disabled={pending}
            value={initialUrl}
            aria-label="起始网址"
            aria-invalid={Boolean(urlError)}
            onChange={(event) => {
              setInitialUrl(event.target.value)
              if (urlError) setUrlError("")
            }}
            placeholder="输入网址，如 github.com"
            className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/65 disabled:opacity-50"
          />
          {initialUrl.length > 0 && !pending && (
            <button
              type="button"
              aria-label="清空网址"
              onClick={() => {
                setInitialUrl("")
                if (urlError) setUrlError("")
              }}
              className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <XIcon className="size-3.5" />
            </button>
          )}
          <Button
            type="submit"
            disabled={pending}
            className="h-8 shrink-0 gap-1 rounded-full px-3.5 text-xs font-medium"
          >
            {pending ? (
              <>
                <Loader2Icon className="size-3.5 motion-safe:animate-spin" />
                <span>启动中</span>
              </>
            ) : trimmedUrl.length > 0 ? (
              <>
                <span>前往</span>
                <ArrowRightIcon className="size-3.5" />
              </>
            ) : (
              <>
                <span>打开</span>
                <ArrowRightIcon className="size-3.5" />
              </>
            )}
          </Button>
        </div>

        {urlError && (
          <p role="alert" className="mt-2 text-center text-xs text-destructive">
            {urlError}
          </p>
        )}

        {isTaskBot && persistentProfileSupported && (
          <div className="mt-5 flex flex-col items-center gap-3">
            <div
              role="radiogroup"
              aria-label="登录状态"
              className="inline-flex items-center rounded-full border border-border/70 bg-muted/65 p-0.5"
            >
              <button
                type="button"
                role="radio"
                aria-checked={!incognito}
                disabled={pending}
                onClick={() => setIncognito(false)}
                className={cn(
                  "flex h-7 items-center gap-1.5 rounded-full px-3 text-xs transition-all",
                  !incognito
                    ? "bg-card font-medium text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <KeyRoundIcon className="size-3.5" />
                <span>保留登录态</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={incognito}
                disabled={pending}
                onClick={() => setIncognito(true)}
                className={cn(
                  "flex h-7 items-center gap-1.5 rounded-full px-3 text-xs transition-all",
                  incognito
                    ? "bg-card font-medium text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <EyeOffIcon className="size-3.5" />
                <span>无痕模式</span>
              </button>
            </div>

            {onClearBrowserState && (
              <ClearBrowserStateControl
                label="清空已保存登录态"
                disabled={pending}
                onClear={onClearBrowserState}
              />
            )}
          </div>
        )}
      </div>
    </form>
  )
}
