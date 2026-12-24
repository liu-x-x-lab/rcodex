import * as React from "react"
import { copyTextToClipboard } from "@/lib/clipboard-files"
import { reportConsoleClientError } from "@/lib/console-error-reporter"
import {
  areResetKeysEqual,
  consoleBuildId,
  extractComponentName,
  hasConsoleDraft,
  recoverySummary,
  retryImport,
  trackRetryAttempt,
  type ConsoleRecoveryScope,
} from "@/lib/console-recovery"
import { translateText as t } from "@/lib/i18n"

export type ConsoleErrorBoundaryVariant = "page" | "panel" | "inline" | "compact" | "silent"

export interface ConsoleErrorBoundaryProps extends React.PropsWithChildren {
  scope?: ConsoleRecoveryScope
  variant?: ConsoleErrorBoundaryVariant
  resetKeys?: readonly unknown[]
  onReset?: () => void
  fallbackActionLabel?: string
  onFallbackAction?: () => void
  getDraftText?: () => string
  className?: string
}

type State = {
  failure: { error: unknown; component: string | null } | null
  repeatedFailure: boolean
}

function defaultVariantForScope(scope: ConsoleRecoveryScope): ConsoleErrorBoundaryVariant {
  if (scope === "panel") return "panel"
  if (scope === "composer") return "inline"
  if (scope === "chrome" || scope === "item") return "compact"
  return "page"
}

export class ConsoleErrorBoundary extends React.Component<ConsoleErrorBoundaryProps, State> {
  state: State = { failure: null, repeatedFailure: false }
  private retryTimestamps: number[] = []

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { failure: { error, component: null } }
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    const scope = this.props.scope ?? "view"
    const component = extractComponentName(info.componentStack)
    const now = Date.now()
    const recent = this.retryTimestamps.filter((ts) => now - ts >= 0 && now - ts <= 5000)
    this.retryTimestamps = recent
    // 仅在本地控制台保留原始异常和组件栈，页面诊断摘要仍只输出脱敏字段。
    console.error(`[ConsoleErrorBoundary] build=${consoleBuildId} scope=${scope}`, error, info.componentStack)
    reportConsoleClientError(error, scope, component)
    this.setState({ failure: { error, component }, repeatedFailure: recent.length >= 2 })
  }

  componentDidUpdate(prevProps: ConsoleErrorBoundaryProps) {
    if (!areResetKeysEqual(prevProps.resetKeys, this.props.resetKeys)) {
      this.retryTimestamps = []
      if (this.state.failure !== null || this.state.repeatedFailure) {
        this.setState({ failure: null, repeatedFailure: false })
      }
    }
  }

  private handleRetry = () => {
    const failure = this.state.failure
    if (!failure) return
    const next = trackRetryAttempt(this.retryTimestamps, Date.now())
    this.retryTimestamps = next.timestamps
    retryImport(failure.error)
    this.props.onReset?.()
    this.setState({ failure: null, repeatedFailure: false })
  }

  render() {
    const { failure, repeatedFailure } = this.state
    // 正常态严格零额外 DOM 节点，保证虚拟列表与全局壳层零性能退化。
    if (!failure) return this.props.children

    const scope = this.props.scope ?? "view"
    const variant = this.props.variant ?? defaultVariantForScope(scope)
    if (variant === "silent") return null

    const commonProps = {
      error: failure.error,
      component: failure.component,
      scope,
      repeatedFailure,
      retry: this.handleRetry,
      fallbackActionLabel: this.props.fallbackActionLabel,
      onFallbackAction: this.props.onFallbackAction,
      getDraftText: this.props.getDraftText,
      className: this.props.className,
    }

    if (variant === "compact") return <CompactRecoveryStrip {...commonProps} />
    if (variant === "inline") return <InlineComposerRecovery {...commonProps} />
    if (variant === "panel") return <PanelRecoveryCard {...commonProps} />
    return <RecoveryCard {...commonProps} />
  }
}

interface RecoveryViewProps {
  error: unknown
  component: string | null
  scope: ConsoleRecoveryScope
  repeatedFailure: boolean
  retry: () => void
  fallbackActionLabel?: string
  onFallbackAction?: () => void
  getDraftText?: () => string
  className?: string
}

function DiagnosticsDetails({
  summary,
  compact = false,
}: {
  summary: string
  compact?: boolean
}) {
  const [copyStatus, setCopyStatus] = React.useState("")
  const handleCopy = async () => {
    try {
      await copyTextToClipboard(summary)
      setCopyStatus("已复制")
    } catch {
      setCopyStatus("复制失败，请手动选中复制")
    }
  }
  return (
    <details className="min-w-0 text-xs text-muted-foreground">
      <summary className="cursor-pointer select-none">{t(compact ? "诊断" : "诊断信息")}</summary>
      <pre className="my-2 max-h-40 overflow-auto rounded-lg bg-muted p-2.5 text-[11px] break-all whitespace-pre-wrap select-text">{summary}</pre>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="underline" onClick={handleCopy}>{t("复制诊断信息")}</button>
        {copyStatus && <span role="status">{t(copyStatus)}</span>}
      </div>
    </details>
  )
}

function CompactRecoveryStrip({
  error,
  component,
  scope,
  retry,
  className,
}: RecoveryViewProps) {
  const summary = React.useMemo(
    () => recoverySummary(error, scope, component),
    [error, scope, component]
  )
  const label =
    scope === "item"
      ? "该消息渲染异常"
      : scope === "chrome"
        ? "状态条暂不可用"
        : "部分内容暂不可用"
  return (
    <div
      role="status"
      data-recovery-scope={scope}
      data-recovery-variant="compact"
      className={className ?? "flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg bg-muted/60 px-3 py-1.5 text-xs text-muted-foreground"}
    >
      <span>{t(label)}</span>
      <button
        type="button"
        className="shrink-0 font-medium text-foreground underline underline-offset-2"
        onClick={retry}
      >
        {t("重试")}
      </button>
      {scope === "item" && <DiagnosticsDetails summary={summary} compact />}
    </div>
  )
}

function InlineComposerRecovery({
  error,
  component,
  scope,
  repeatedFailure,
  retry,
  getDraftText,
  className,
}: RecoveryViewProps) {
  const summary = React.useMemo(
    () => recoverySummary(error, scope, component),
    [error, scope, component]
  )
  // 仅从父级 ref 本地读取草稿用于复制兜底，严禁写入 recoverySummary 诊断摘要。
  const readDraft = React.useCallback(() => {
    try {
      return getDraftText?.() ?? ""
    } catch {
      return ""
    }
  }, [getDraftText])
  const [draftText, setDraftText] = React.useState(readDraft)
  React.useEffect(() => {
    const latest = readDraft()
    setDraftText((prev) => (prev === latest ? prev : latest))
  }, [readDraft])
  const [draftCopyStatus, setDraftCopyStatus] = React.useState("")
  const handleCopyDraft = async () => {
    const text = readDraft() || draftText
    if (!text) return
    try {
      await copyTextToClipboard(text)
      setDraftCopyStatus("已复制")
    } catch {
      setDraftCopyStatus("复制失败，请手动选中复制")
    }
  }

  return (
    <div
      role="alert"
      data-recovery-scope={scope}
      data-recovery-variant="inline"
      className={className ?? "grid min-w-0 gap-2 rounded-2xl bg-muted/60 px-4 py-3 text-xs text-foreground"}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="font-medium">{t("输入区显示异常")}</span>
          {repeatedFailure && (
            <span className="text-muted-foreground">{t("问题仍存在，可复制诊断信息或刷新页面。")}</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {draftText.length > 0 && (
            <button
              type="button"
              className="rounded-lg bg-secondary px-2.5 py-1.5 font-medium text-secondary-foreground"
              onClick={handleCopyDraft}
            >
              {t("复制已输入草稿")}
            </button>
          )}
          <button
            type="button"
            className="rounded-lg bg-primary px-2.5 py-1.5 font-medium text-primary-foreground"
            onClick={retry}
          >
            {t("重置输入区")}
          </button>
        </div>
      </div>
      {draftCopyStatus && (
        <span role="status" className="text-muted-foreground">{t(draftCopyStatus)}</span>
      )}
      <DiagnosticsDetails summary={summary} />
    </div>
  )
}

function PanelRecoveryCard({
  error,
  component,
  scope,
  repeatedFailure,
  retry,
  fallbackActionLabel,
  onFallbackAction,
  className,
}: RecoveryViewProps) {
  const summary = React.useMemo(
    () => recoverySummary(error, scope, component),
    [error, scope, component]
  )
  return (
    <section
      data-recovery-scope={scope}
      data-recovery-variant="panel"
      className={className ?? "flex h-full min-h-40 flex-1 overflow-auto bg-background p-5 text-foreground"}
    >
      <div className="m-auto grid w-full min-w-0 max-w-sm gap-3 text-sm">
        <h3 role="alert" className="text-sm font-semibold">{t("面板加载未完成")}</h3>
        {repeatedFailure && (
          <p className="text-xs text-muted-foreground">{t("问题仍存在，可复制诊断信息或刷新页面。")}</p>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
            onClick={retry}
          >
            {t("重试")}
          </button>
          {onFallbackAction && (
            <button
              type="button"
              className="rounded-lg bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground"
              onClick={onFallbackAction}
            >
              {t(fallbackActionLabel || "关闭")}
            </button>
          )}
        </div>
        <DiagnosticsDetails summary={summary} />
      </div>
    </section>
  )
}

// 根级恢复页不能依赖已崩溃的主题、弹窗或通知 Provider。
function RecoveryCard({
  error,
  component,
  scope,
  repeatedFailure,
  retry,
  fallbackActionLabel,
  onFallbackAction,
}: RecoveryViewProps) {
  const summary = React.useMemo(
    () => recoverySummary(error, scope, component),
    [error, scope, component]
  )
  const [draft] = React.useState(hasConsoleDraft)
  const reload = () => {
    if ((draft || hasConsoleDraft()) && !window.confirm(t("重新加载会丢失未保存的内容，仍要继续吗？"))) return
    window.location.reload()
  }
  return (
    <section
      data-recovery-scope={scope}
      data-recovery-variant="page"
      className="flex h-full min-h-0 flex-1 overflow-auto bg-background p-5 text-foreground"
    >
      <div className="m-auto grid min-w-0 max-w-md gap-4 text-sm">
        <h2 role="alert" className="text-base font-semibold">{t("页面加载未完成")}</h2>
        {draft && <p className="text-muted-foreground">{t("请先保存未提交的内容，再重新加载。")}</p>}
        {repeatedFailure && (
          <p className="text-muted-foreground">{t("问题仍存在，可复制诊断信息或刷新页面。")}</p>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="rounded-lg bg-primary px-3 py-2 text-primary-foreground"
            onClick={retry}
          >
            {t("重试当前页")}
          </button>
          {onFallbackAction && fallbackActionLabel && (
            <button
              type="button"
              className="rounded-lg bg-secondary px-3 py-2 text-secondary-foreground"
              onClick={onFallbackAction}
            >
              {t(fallbackActionLabel)}
            </button>
          )}
          <button
            type="button"
            className="rounded-lg bg-muted px-3 py-2 text-foreground"
            onClick={reload}
          >
            {t("重新加载")}
          </button>
        </div>
        <DiagnosticsDetails summary={summary} />
      </div>
    </section>
  )
}

export interface ConsoleViewBoundaryProps extends React.ComponentProps<typeof React.Suspense> {
  scope?: ConsoleRecoveryScope
  variant?: ConsoleErrorBoundaryVariant
  resetKeys?: readonly unknown[]
  onReset?: () => void
  fallbackActionLabel?: string
  onFallbackAction?: () => void
}

export function ConsoleViewBoundary({
  scope = "view",
  variant,
  resetKeys,
  onReset,
  fallbackActionLabel,
  onFallbackAction,
  ...suspenseProps
}: ConsoleViewBoundaryProps) {
  return (
    <ConsoleErrorBoundary
      scope={scope}
      variant={variant}
      resetKeys={resetKeys}
      onReset={onReset}
      fallbackActionLabel={fallbackActionLabel}
      onFallbackAction={onFallbackAction}
    >
      <React.Suspense {...suspenseProps} />
    </ConsoleErrorBoundary>
  )
}
