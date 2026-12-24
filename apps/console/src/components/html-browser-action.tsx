import * as React from "react"
import { ExternalLinkIcon, XIcon } from "lucide-react"
import { useRequestEpoch } from "@/hooks/use-request-epoch"
import { canOpenGroupFileLocally, openGroupHtmlInBrowser, type BrowserSource } from "@/lib/botgroup-file-source"
import { GatewayApiError } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import {
  ensureLocalAppOpenState, getLocalAppOpenStatus, localAppScope, subscribeLocalAppOpenEnabled,
} from "@/lib/local-app-open-state"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

export type BrowserAction = ReturnType<typeof useHtmlBrowserAction>

export function useHtmlBrowserAction(source: BrowserSource | null) {
  const { t } = useI18n()
  const epoch = useRequestEpoch()
  const status = React.useSyncExternalStore(subscribeLocalAppOpenEnabled, getLocalAppOpenStatus, getLocalAppOpenStatus)
  const [opening, setOpening] = React.useState(false)
  const [guide, setGuide] = React.useState(false)
  const busy = React.useRef(false)
  const fileName = source?.kind === "attachment" ? source.attachment.originalName : source?.source.fileName
  const visible = status !== "unavailable" && !!source && !!fileName && /\.html?$/i.test(fileName)
    && (source.kind === "attachment" || canOpenGroupFileLocally(source.source))

  React.useLayoutEffect(() => {
    busy.current = false
    setOpening(false)
    setGuide(false)
    if (visible) void ensureLocalAppOpenState()
    return epoch.cancel
  }, [epoch, source, visible])

  async function open() {
    if (!visible || !source || busy.current) return
    const request = epoch.begin()
    const scope = localAppScope()
    const current = () => request.isCurrent() && scope()
    busy.current = true
    setOpening(true)
    setGuide(false)
    try {
      // 探测失败不等于关闭权限，瞬态错误交由实际打开接口裁决。
      await ensureLocalAppOpenState()
      if (!current() || getLocalAppOpenStatus() === "unavailable") return
      if (getLocalAppOpenStatus() === "disabled") {
        setGuide(true)
        return
      }
      await openGroupHtmlInBrowser(source, current)
      if (current()) toast.add({ type: "success", title: t(`已在浏览器中打开「${fileName}」`) })
    } catch (error) {
      if (!current() || getLocalAppOpenStatus() === "unavailable") return
      if (getLocalAppOpenStatus() === "disabled") {
        setGuide(true)
        return
      }
      const missing = error instanceof GatewayApiError && [404, 409, 410].includes(error.status)
      toast.add({
        type: "error", title: t("无法在浏览器中打开"),
        description: t(missing ? "文件已失效或不存在，可下载到本地查看。" : "请检查本机默认浏览器设置，或下载到本地查看。"),
      })
    } finally {
      if (request.isCurrent()) {
        busy.current = false
        setOpening(false)
      }
    }
  }

  return visible ? { open, opening, guide: guide && status !== "enabled", dismiss: () => setGuide(false) } : null
}

export function BrowserButton({ action, mode = "toolbar" }: {
  action: BrowserAction
  mode?: "toolbar" | "compact" | "fallback"
}) {
  const { t } = useI18n()
  if (!action) return null
  return (
    <Tooltip>
      <TooltipTrigger render={
        <Button type="button" variant="outline" size={mode === "compact" ? "icon-xs" : mode === "fallback" ? "sm" : "xs"}
          disabled={action.opening} onClick={action.open} aria-label={t("使用浏览器打开")} />
      }>
        {action.opening ? <Spinner className="size-3" /> : <ExternalLinkIcon className="size-3" />}
        {mode === "toolbar" && <span className="hidden lg:inline">{t("浏览器打开")}</span>}
        {mode === "fallback" && t("使用浏览器打开")}
      </TooltipTrigger>
      <TooltipContent side="bottom">{t("使用本机默认浏览器打开")}</TooltipContent>
    </Tooltip>
  )
}

export function BrowserPermissionBanner({ action, close, download, downloading }: {
  action: BrowserAction
  close: () => void
  download?: () => void
  downloading?: boolean
}) {
  const { t } = useI18n()
  if (!action?.guide) return null
  return (
    <div role="status" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-warning-border bg-warning-soft px-3 py-2 text-xs text-warning-foreground">
      <span className="mr-auto">{t("需先开启「允许本机默认应用打开文件」权限。")}</span>
      <Button type="button" size="xs" variant="outline" onClick={() => {
        close()
        window.location.hash = "#system/security"
      }}>{t("前往安全设置")}</Button>
      {download && <Button type="button" size="xs" variant="ghost" disabled={downloading} onClick={download}>{t("下载查看")}</Button>}
      <Button type="button" size="icon-xs" variant="ghost" aria-label={t("关闭")} onClick={action.dismiss}><XIcon /></Button>
    </div>
  )
}
