import * as React from "react"
import { copyTextToClipboard } from "@/lib/clipboard-files"
import { reportConsoleClientError } from "@/lib/console-error-reporter"
import {
  consoleBuildId,
  extractComponentName,
  hasConsoleDraft,
  recoverySummary,
  retryImport,
} from "@/lib/console-recovery"
import { translateText as t } from "@/lib/i18n"

type Scope = "root" | "view"
type State = { failure: { error: unknown; component: string | null } | null }

export class ConsoleErrorBoundary extends React.Component<
  React.PropsWithChildren<{ scope?: Scope }>, State
> {
  state: State = { failure: null }

  static getDerivedStateFromError(error: unknown): State {
    return { failure: { error, component: null } }
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    const scope = this.props.scope ?? "view"
    const component = extractComponentName(info.componentStack)
    // 仅在本地控制台保留原始异常和组件栈，页面诊断摘要仍只输出脱敏字段。
    console.error(`[ConsoleErrorBoundary] build=${consoleBuildId} scope=${scope}`, error, info.componentStack)
    reportConsoleClientError(error, scope, component)
    this.setState({ failure: { error, component } })
  }

  render() {
    const { failure } = this.state
    if (!failure) return this.props.children
    return <RecoveryCard error={failure.error} component={failure.component} scope={this.props.scope ?? "view"} retry={() => {
      retryImport(failure.error)
      this.setState({ failure: null })
    }}/>
  }
}

// 根级恢复页不能依赖已崩溃的主题、弹窗或通知 Provider。
function RecoveryCard({error, component, scope, retry}: {
  error: unknown
  component: string | null
  scope: Scope
  retry: () => void
}) {
  const summary = React.useMemo(
    () => recoverySummary(error, scope, component),
    [error, scope, component]
  )
  const [draft] = React.useState(hasConsoleDraft)
  const [copyStatus, setCopyStatus] = React.useState("")
  const reload = () => {
    if ((draft || hasConsoleDraft()) && !window.confirm(t("重新加载会丢失未保存的内容，仍要继续吗？"))) return
    window.location.reload()
  }
  return <section className="flex h-full min-h-0 flex-1 overflow-auto bg-background p-5 text-foreground">
    <div className="m-auto grid min-w-0 max-w-md gap-4 text-sm">
      <h2 role="alert" className="text-base font-semibold">{t("页面加载未完成")}</h2>
      {draft && <p className="text-muted-foreground">{t("请先保存未提交的内容，再重新加载。")}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="rounded-lg bg-primary px-3 py-2 text-primary-foreground" onClick={retry}>{t("重试当前页")}</button>
        <button type="button" className="rounded-lg border px-3 py-2" onClick={reload}>{t("重新加载")}</button>
      </div>
      <details className="min-w-0 text-xs text-muted-foreground">
        <summary className="cursor-pointer">{t("诊断信息")}</summary>
        <pre className="my-3 rounded-lg bg-muted p-3 break-all whitespace-pre-wrap select-text">{summary}</pre>
        <button type="button" className="underline" onClick={async () => {
          try { await copyTextToClipboard(summary); setCopyStatus("已复制") }
          catch { setCopyStatus("复制失败，请手动选中复制") }
        }}>{t("复制诊断信息")}</button>
        <span role="status" className="ml-2">{t(copyStatus)}</span>
      </details>
    </div>
  </section>
}

export function ConsoleViewBoundary(props: React.ComponentProps<typeof React.Suspense>) {
  return <ConsoleErrorBoundary><React.Suspense {...props} /></ConsoleErrorBoundary>
}
