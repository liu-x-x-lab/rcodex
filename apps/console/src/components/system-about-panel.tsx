import * as React from "react"
import {
  AlertCircleIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  GlobeIcon,
  MessageSquareWarningIcon,
  QrCodeIcon,
  RefreshCwIcon,
  RotateCwIcon,
  UsersIcon,
  WifiOffIcon,
} from "lucide-react"
import { RcLogoAvatar } from "@/components/rc-logo-avatar"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemSeparator,
  ItemTitle,
} from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { MetaText, StatusDot } from "@/components/ui/tag-meta"
import { toast } from "@/components/ui/toast"
import { copyTextToClipboard } from "@/lib/clipboard-files"
import {
  applyRuntimeUpdateStatus,
  deriveGatewayUpdatePresentation,
  refreshGatewayUpdateState,
  shouldPollGatewayUpdate,
  useGatewayUpdateState,
} from "@/lib/gateway-update-state"
import { useI18n } from "@/lib/i18n"
import { platformApi } from "@/lib/platform-api"
import { updateHost, updateMessage } from "@/lib/update-diagnostic"
import { cn } from "@/lib/utils"

const RCODEX_GITHUB_URL = "https://github.com/liu-x-x-lab/rcodex"
const RCODEX_ISSUES_URL = "https://github.com/liu-x-x-lab/rcodex/issues"
const RCODEX_WEBSITE_URL = "https://rcodex.org"
const RCODEX_PRIVACY_URL = "https://rcodex.org/privacy.html"
const RCODEX_TERMS_URL = "https://rcodex.org/terms.html"
const RCODEX_WECOM_QR_URL = "https://rcodex.org/assets/wecom-contact.webp"
const NPM_UPGRADE_CMD = "npm install -g @rcodex-lab/gateway"

/** 严格白名单脱敏环境信息（禁含 URL、IP、Token、账号或主机名）。 */
function buildSanitizedEnvInfo(version: string): string {
  const safeVersion = version.trim() || "unknown"
  if (typeof navigator === "undefined") {
    return `rCodex Gateway v${safeVersion}`
  }
  const ua = navigator.userAgent || ""
  let os = "Unknown OS"
  if (/Windows NT/i.test(ua)) os = "Windows"
  else if (/Mac OS X|Macintosh/i.test(ua)) os = "macOS"
  else if (/Android/i.test(ua)) os = "Android"
  else if (/iPhone|iPad|iPod/i.test(ua)) os = "iOS"
  else if (/Linux/i.test(ua)) os = "Linux"

  let browser = "Browser"
  if (/Edg\//i.test(ua)) browser = "Edge"
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = "Chrome"
  else if (/Firefox\//i.test(ua)) browser = "Firefox"
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = "Safari"

  return `rCodex Gateway v${safeVersion} · ${os} / ${browser}`
}

function formatReleaseDate(value?: string): string {
  const raw = (value ?? "").trim()
  if (!raw) return ""
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})/)
  if (match) return match[1]!
  const parsed = new Date(raw)
  if (Number.isNaN(parsed.getTime())) return ""
  return parsed.toISOString().slice(0, 10)
}

function GitHubMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z" />
    </svg>
  )
}

/**
 * Console「系统管理 → 关于（#system/about）」轻量双卡面板。
 * 首屏不阻塞于全局系统概览加载，品牌、版本号、资源链接与加群入口立即可用。
 */
export function SystemAboutPanel({ fallbackVersion }: { fallbackVersion?: string }) {
  const { t } = useI18n()
  const { diagnostics, runtimeStatus, loading, loaded, checkError } = useGatewayUpdateState()
  const sourceHost = updateHost(diagnostics?.gatewayUpdate?.sourceUrl || diagnostics?.updateSourceUrl)
  const [acting, setActing] = React.useState(false)
  const [restartConfirmOpen, setRestartConfirmOpen] = React.useState(false)
  const [copiedEnv, setCopiedEnv] = React.useState(false)
  const [copiedCmd, setCopiedCmd] = React.useState(false)
  const [manualNotesState, setManualNotesState] = React.useState<{ key: string; expanded: boolean } | null>(null)
  const [qrOpen, setQrOpen] = React.useState(false)
  const [qrStatus, setQrStatus] = React.useState<"loading" | "ready" | "error">("loading")
  const [qrCacheBust, setQrCacheBust] = React.useState(0)

  const presentation = React.useMemo(
    () =>
      deriveGatewayUpdatePresentation({
        diagnostics,
        runtimeStatus,
        fallbackVersion,
        checkError,
      }),
    [diagnostics, runtimeStatus, fallbackVersion, checkError]
  )

  React.useEffect(() => {
    if (!loaded) {
      void refreshGatewayUpdateState({ silent: true })
    }
  }, [loaded])

  // 下载安装或重启升级进行中时短轮询至终态，重启阶段容忍服务短暂不可达
  React.useEffect(() => {
    if (!shouldPollGatewayUpdate(runtimeStatus)) return
    let active = true
    let timerId: number | undefined
    let restartErrors = 0
    const prevPhase = runtimeStatus?.phase

    const poll = async () => {
      try {
        const resp = await platformApi.getGatewayUpdateStatus()
        if (!active) return
        const next = resp.status ?? null
        applyRuntimeUpdateStatus(next)

        if (next && !shouldPollGatewayUpdate(next)) {
          await refreshGatewayUpdateState({ silent: true })
          if (!active) return
          if (prevPhase === "installing" && next.phase === "ready") {
            toast.add({ title: t("新版本已下载就绪，点击重启即可生效。"), type: "success" })
          } else if (prevPhase === "restarting" && next.phase === "idle") {
            toast.add({
              title: next.currentVersion
                ? t(`Gateway 已更新至 v${next.currentVersion}`)
                : t("Gateway 已重启完成"),
              type: "success",
            })
          } else if (next.phase === "failed") {
            toast.add({
              title: prevPhase === "restarting" ? t("重启升级失败") : t("下载更新失败"),
              description: updateMessage(next.errorMessage) || t("请稍后重试"),
              type: "error",
            })
          }
          return
        }
      } catch {
        if (!active) return
        if (prevPhase === "restarting") {
          restartErrors += 1
          if (restartErrors >= 40) {
            toast.add({ title: t("等待 Gateway 重启超时，请刷新页面确认状态"), type: "warning" })
            return
          }
        }
      }
      if (active) {
        timerId = window.setTimeout(() => {
          void poll()
        }, 1500)
      }
    }

    timerId = window.setTimeout(() => {
      void poll()
    }, 1500)

    return () => {
      active = false
      if (timerId !== undefined) window.clearTimeout(timerId)
    }
  }, [runtimeStatus, t])

  async function handleCopyEnv() {
    try {
      await copyTextToClipboard(buildSanitizedEnvInfo(presentation.currentVersion))
      setCopiedEnv(true)
      toast.add({ title: t("环境信息已复制到剪贴板"), type: "success" })
      window.setTimeout(() => setCopiedEnv(false), 1800)
    } catch {
      toast.add({ title: t("复制失败"), type: "error" })
    }
  }

  async function handleCopyUpgradeCmd() {
    try {
      await copyTextToClipboard(NPM_UPGRADE_CMD)
      setCopiedCmd(true)
      toast.add({ title: t("升级命令已复制到剪贴板"), type: "success" })
      window.setTimeout(() => setCopiedCmd(false), 1800)
    } catch {
      toast.add({ title: t("复制失败"), type: "error" })
    }
  }

  async function handleCheckUpdates() {
    if (loading || presentation.busy) return
    const nextSnapshot = await refreshGatewayUpdateState({ silent: false })
    const next = deriveGatewayUpdatePresentation({
      diagnostics: nextSnapshot.diagnostics,
      runtimeStatus: nextSnapshot.runtimeStatus,
      fallbackVersion,
      checkError: nextSnapshot.checkError,
    })

    if (nextSnapshot.checkError) return
    if (next.phase === "installing" || next.phase === "restarting") {
      toast.add({ title: t(next.statusText), type: "info" })
      return
    }
    if (next.hasUpdateIndicator) {
      toast.add({
        title: next.targetVersion ? t(`发现新版本 v${next.targetVersion}`) : t("发现可用更新"),
        type: "info",
      })
      return
    }
    toast.add({ title: t("当前已是最新版本"), type: "success" })
  }

  async function handleDownload() {
    if (acting || presentation.busy) return
    setActing(true)
    try {
      const resp = await platformApi.downloadGatewayUpdate()
      const next = resp.status ?? runtimeStatus
      applyRuntimeUpdateStatus(next)
      if (next?.supported === false) {
        toast.add({
          title: t("无法启动下载"),
          description: t(next.unsupportedReason || "此 Gateway 不是通过全局 npm 安装，请在部署设备上更新。"),
          type: "error",
        })
      } else {
        toast.add({ title: t("已开始后台下载 Gateway 更新"), type: "info" })
      }
    } catch (err) {
      toast.add({
        title: t("无法启动下载"),
        description: err instanceof Error ? updateMessage(err.message) : t("请稍后重试"),
        type: "error",
      })
    } finally {
      setActing(false)
    }
  }

  async function handleRestart() {
    if (acting || presentation.busy) return
    setActing(true)
    try {
      const resp = await platformApi.restartGatewayUpdate()
      setRestartConfirmOpen(false)
      applyRuntimeUpdateStatus(resp.status ?? runtimeStatus)
      toast.add({ title: t("Gateway 正在重启升级…"), type: "success" })
    } catch (err) {
      toast.add({
        title: t("重启升级失败"),
        description: err instanceof Error ? updateMessage(err.message) : t("请稍后重试"),
        type: "error",
      })
    } finally {
      setActing(false)
    }
  }

  function handleOpenQr() {
    setQrStatus("loading")
    setQrOpen(true)
  }

  function handleRetryQr() {
    setQrStatus("loading")
    setQrCacheBust(Date.now())
  }

  const displayVersion = presentation.currentVersion || "—"
  const noteVersion = presentation.targetVersion || presentation.latestVersion || presentation.currentVersion
  const isNewRelease =
    presentation.versionRelation === "update-available" ||
    presentation.phase === "installing" ||
    presentation.phase === "ready" ||
    presentation.phase === "restarting"
  const noteLabel = isNewRelease && noteVersion
    ? t(`v${noteVersion} 新版本内容`)
    : presentation.versionRelation === "ahead-of-manifest" && presentation.latestVersion
      ? t(`线上 v${presentation.latestVersion} 内容`)
      : noteVersion
        ? t(`v${noteVersion} 更新内容`)
        : t("更新内容")
  const formattedDate = formatReleaseDate(presentation.publishedAt)
  const hasManifestFailure = Boolean(checkError) || (presentation.isError && presentation.phase !== "failed")
  const showUnsupportedStrip = !presentation.supported && presentation.phase === "idle" && !hasManifestFailure
  const showReleaseSkeleton = !loaded && loading
  const showReleaseStrip =
    !showReleaseSkeleton &&
    !hasManifestFailure &&
    (presentation.releaseHighlights.length > 0 || Boolean(presentation.releaseNotesUrl))
  const defaultExpanded = isNewRelease && presentation.releaseHighlights.length > 0
  const stripKey = `${presentation.phase}:${presentation.versionRelation}:${noteVersion}`
  const notesExpanded =
    manualNotesState?.key === stripKey ? manualNotesState.expanded : defaultExpanded
  const canToggleNotes = presentation.releaseHighlights.length > 0
  const qrImgSrc = qrCacheBust > 0 ? `${RCODEX_WECOM_QR_URL}?t=${qrCacheBust}` : RCODEX_WECOM_QR_URL

  const updateBadge =
    presentation.phase === "ready" && presentation.targetVersion ? (
      <span className="inline-flex items-center rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-medium text-success-foreground tabular-nums">
        {t(`v${presentation.targetVersion} 已就绪`)}
      </span>
    ) : presentation.hasUpdateIndicator && presentation.targetVersion ? (
      <span className="inline-flex items-center rounded-full bg-info-soft px-2 py-0.5 text-[11px] font-medium text-info-foreground tabular-nums">
        {t(`新版本 v${presentation.targetVersion}`)}
      </span>
    ) : null

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6 pb-8">
      {/* 主卡 1：品牌身份 · 版本更新 · 内嵌轻量更新摘要条 */}
      <div className="tonal-surface flex flex-col rounded-xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-1 basis-64 items-start gap-3.5">
            <RcLogoAvatar size="lg" title="rCodex" className="size-12 rounded-[14px]" />
            <div className="flex min-w-0 flex-col gap-0.5">
              <h2 className="text-lg leading-snug font-semibold tracking-[-0.02em] text-foreground">
                rCodex
              </h2>
              <p className="text-[13px] leading-relaxed text-muted-foreground">
                {t("开源自托管的多端 AI 编程助手与 Gateway 控制台")}
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                <MetaText className="font-mono">v{displayVersion}</MetaText>
                <span aria-hidden="true" className="text-[11.5px] text-muted-foreground/60 select-none">
                  ·
                </span>
                <MetaText className="font-mono">GNU AGPL-3.0</MetaText>
                {updateBadge}
              </div>
            </div>
          </div>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void handleCopyEnv()}
          >
            {copiedEnv ? (
              <CheckIcon data-icon="inline-start" />
            ) : (
              <CopyIcon data-icon="inline-start" />
            )}
            <span>{copiedEnv ? t("已复制") : t("复制环境信息")}</span>
          </Button>
        </div>

        <ItemSeparator className="my-4 bg-border/45" />

        {/* 在线更新状态行 */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {!loaded && loading ? (
            <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
              <Spinner className="size-3.5" />
              <span>{t("正在检查更新…")}</span>
            </span>
          ) : presentation.busy ? (
            <span className="inline-flex min-w-0 items-center gap-2 text-xs text-foreground">
              <Spinner className="size-3.5 shrink-0" />
              <span className="wrap-anywhere">{t(presentation.statusText)}</span>
            </span>
          ) : hasManifestFailure ? (
            <StatusDot tone="error">{t("检查更新失败")}</StatusDot>
          ) : presentation.phase === "failed" ? (
            <StatusDot tone="error">{t(presentation.statusText)}</StatusDot>
          ) : presentation.phase === "ready" ? (
            <StatusDot tone="success">{t(presentation.statusText)}</StatusDot>
          ) : presentation.action === "download" ? (
            <StatusDot tone="info">{t(presentation.statusText)}</StatusDot>
          ) : !presentation.supported ? (
            <StatusDot tone="muted">{t(presentation.unsupportedReason)}</StatusDot>
          ) : (
            <StatusDot tone="success">{t(presentation.statusText)}</StatusDot>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={loading || presentation.busy}
              onClick={() => void handleCheckUpdates()}
            >
              {loading ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <RefreshCwIcon data-icon="inline-start" />
              )}
              <span>{hasManifestFailure ? t("重试") : t("检查更新")}</span>
            </Button>

            {presentation.busy ? (
              <Button type="button" size="sm" variant="secondary" disabled>
                <Spinner data-icon="inline-start" />
                <span>{t(presentation.actionLabel)}</span>
              </Button>
            ) : presentation.action === "download" ? (
              <Button
                type="button"
                size="sm"
                disabled={acting}
                onClick={() => void handleDownload()}
              >
                <DownloadIcon data-icon="inline-start" />
                <span>{t(presentation.actionLabel)}</span>
              </Button>
            ) : presentation.action === "restart" ? (
              <Button
                type="button"
                size="sm"
                disabled={acting}
                onClick={() => setRestartConfirmOpen(true)}
              >
                <RotateCwIcon data-icon="inline-start" />
                <span>{t("立即重启升级")}</span>
              </Button>
            ) : null}
          </div>
        </div>

        {/* 离线 / 检查失败软底 Alert */}
        {hasManifestFailure && (
          <Alert
            variant="destructive"
            className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg border-0 px-3 py-2.5 text-xs"
          >
            <div className="flex min-w-0 flex-1 basis-56 items-start gap-2">
              <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" />
              <AlertDescription className="text-xs leading-relaxed text-destructive-foreground">
                <span>{checkError || presentation.errorMessage}</span>
                {sourceHost && (
                  <span className="ml-1.5 font-mono text-[11px] opacity-85 break-all">
                    {sourceHost}
                  </span>
                )}
              </AlertDescription>
            </div>
            <a
              href={presentation.releaseNotesUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex shrink-0 items-center gap-1 font-medium text-destructive-foreground underline underline-offset-3 hover:opacity-85"
            >
              <span>GitHub Releases</span>
              <ExternalLinkIcon className="size-3" />
            </a>
          </Alert>
        )}

        {/* 不支持在线自升级的 L2 软底命令条 */}
        {showUnsupportedStrip && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted px-3 py-2">
            <code className="font-mono text-xs break-all text-foreground">
              {NPM_UPGRADE_CMD}
            </code>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="secondary"
                onClick={() => void handleCopyUpgradeCmd()}
              >
                {copiedCmd ? (
                  <CheckIcon data-icon="inline-start" />
                ) : (
                  <CopyIcon data-icon="inline-start" />
                )}
                <span>{copiedCmd ? t("已复制") : t("复制")}</span>
              </Button>
              {presentation.upgradeDocUrl && (
                <a
                  href={presentation.upgradeDocUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  <span>{t("升级文档")}</span>
                  <ExternalLinkIcon className="size-3" />
                </a>
              )}
            </div>
          </div>
        )}

        {/* 底部内嵌单行轻量更新摘要条 */}
        {showReleaseSkeleton ? (
          <div className="mt-3 rounded-lg bg-muted/70 px-3 py-2" aria-busy="true">
            <Skeleton className="h-5 w-3/5 rounded-md" />
          </div>
        ) : showReleaseStrip ? (
          <div className="mt-3 rounded-lg bg-muted/70 px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
              {canToggleNotes ? (
                <button
                  type="button"
                  aria-expanded={notesExpanded}
                  onClick={() =>
                    setManualNotesState({ key: stripKey, expanded: !notesExpanded })
                  }
                  className="group flex min-w-0 flex-1 basis-52 items-center gap-2 rounded-sm py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="shrink-0 text-xs font-medium text-foreground/85">
                    {noteLabel}
                  </span>
                  {notesExpanded ? (
                    formattedDate ? (
                      <MetaText className="font-mono">{formattedDate}</MetaText>
                    ) : null
                  ) : (
                    <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                      {presentation.releaseHighlights[0]}
                    </span>
                  )}
                  <span className="ml-auto inline-flex shrink-0 items-center gap-0.5 text-[11.5px] text-muted-foreground transition-colors group-hover:text-foreground">
                    <span>{notesExpanded ? t("收起") : t("展开")}</span>
                    <ChevronDownIcon
                      className={cn(
                        "size-3.5 transition-transform duration-150 motion-reduce:transition-none",
                        notesExpanded && "rotate-180"
                      )}
                    />
                  </span>
                </button>
              ) : (
                <div className="flex min-w-0 flex-1 items-center gap-2 py-0.5">
                  <span className="shrink-0 text-xs font-medium text-foreground/85">
                    {noteLabel}
                  </span>
                  {formattedDate && <MetaText className="font-mono">{formattedDate}</MetaText>}
                </div>
              )}

              <a
                href={presentation.releaseNotesUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex shrink-0 items-center gap-1 rounded-sm text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <span>{t("完整日志")}</span>
                <ExternalLinkIcon className="size-3" />
              </a>
            </div>

            {canToggleNotes && notesExpanded && (
              <ul className="mt-2 flex flex-col gap-1.5 border-t border-border/40 pt-2">
                {presentation.releaseHighlights.map((item, idx) => (
                  <li
                    key={`${idx}-${item}`}
                    className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground"
                  >
                    <span
                      aria-hidden="true"
                      className="mt-2 size-1 shrink-0 rounded-full bg-muted-foreground/60"
                    />
                    <span className="min-w-0 wrap-anywhere">{item}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
      </div>

      {/* 主卡 2：社群与官方资源 */}
      <div className="flex flex-col">
        <h3 className="mb-2 px-1 text-xs font-medium text-muted-foreground">
          {t("社群与资源")}
        </h3>
        <ItemGroup className="tonal-surface gap-0 rounded-xl p-1.5">
          <Item className="gap-3 px-3 py-2.5">
            <ItemMedia
              variant="icon"
              className="size-9 rounded-lg bg-muted text-foreground/85"
            >
              <UsersIcon className="size-4" />
            </ItemMedia>
            <ItemContent className="min-w-0 gap-0.5">
              <ItemTitle>{t("官方交流群")}</ItemTitle>
              <ItemDescription className="text-xs">
                {t("微信 / 企业微信扫码加入")}
              </ItemDescription>
            </ItemContent>
            <ItemActions className="shrink-0">
              <Button type="button" variant="secondary" size="sm" onClick={handleOpenQr}>
                <QrCodeIcon data-icon="inline-start" />
                <span>{t("点击加群")}</span>
              </Button>
            </ItemActions>
          </Item>

          <ItemSeparator className="mx-3 my-0 bg-border/45" />

          <Item
            render={
              <a
                href={RCODEX_GITHUB_URL}
                target="_blank"
                rel="noopener noreferrer"
              />
            }
            className="gap-3 px-3 py-2.5"
          >
            <ItemMedia
              variant="icon"
              className="size-9 rounded-lg bg-muted text-foreground/85"
            >
              <GitHubMark className="size-4" />
            </ItemMedia>
            <ItemContent className="min-w-0 gap-0">
              <ItemTitle>{t("GitHub 开源仓库")}</ItemTitle>
            </ItemContent>
            <ItemActions className="min-w-0 shrink-0 text-xs text-muted-foreground">
              <span className="hidden truncate font-mono sm:inline">
                github.com/liu-x-x-lab/rcodex
              </span>
              <ExternalLinkIcon className="size-3.5 shrink-0" />
            </ItemActions>
          </Item>

          <ItemSeparator className="mx-3 my-0 bg-border/45" />

          <Item
            render={
              <a
                href={RCODEX_WEBSITE_URL}
                target="_blank"
                rel="noopener noreferrer"
              />
            }
            className="gap-3 px-3 py-2.5"
          >
            <ItemMedia
              variant="icon"
              className="size-9 rounded-lg bg-muted text-foreground/85"
            >
              <GlobeIcon className="size-4" />
            </ItemMedia>
            <ItemContent className="min-w-0 gap-0">
              <ItemTitle>{t("官方网站")}</ItemTitle>
            </ItemContent>
            <ItemActions className="shrink-0 text-xs text-muted-foreground">
              <span className="font-mono">rcodex.org</span>
              <ExternalLinkIcon className="size-3.5 shrink-0" />
            </ItemActions>
          </Item>

          <ItemSeparator className="mx-3 my-0 bg-border/45" />

          <Item
            render={
              <a
                href={RCODEX_ISSUES_URL}
                target="_blank"
                rel="noopener noreferrer"
              />
            }
            className="gap-3 px-3 py-2.5"
          >
            <ItemMedia
              variant="icon"
              className="size-9 rounded-lg bg-muted text-foreground/85"
            >
              <MessageSquareWarningIcon className="size-4" />
            </ItemMedia>
            <ItemContent className="min-w-0 gap-0">
              <ItemTitle>{t("问题反馈")}</ItemTitle>
            </ItemContent>
            <ItemActions className="shrink-0 text-xs text-muted-foreground">
              <span>GitHub Issues</span>
              <ExternalLinkIcon className="size-3.5 shrink-0" />
            </ItemActions>
          </Item>
        </ItemGroup>
      </div>

      {/* 卡片外轻量合规页脚 */}
      <footer className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <a
          href={RCODEX_PRIVACY_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="transition-colors hover:text-foreground hover:underline"
        >
          {t("隐私政策")}
        </a>
        <span aria-hidden="true" className="text-muted-foreground/50">
          ·
        </span>
        <a
          href={RCODEX_TERMS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="transition-colors hover:text-foreground hover:underline"
        >
          {t("用户协议")}
        </a>
        <span aria-hidden="true" className="text-muted-foreground/50">
          ·
        </span>
        <MetaText className="font-mono">GNU AGPL-3.0</MetaText>
      </footer>

      {/* 点击加群二维码居中 Dialog（打开时惰性加载，深色模式强制纯白静区） */}
      <Dialog open={qrOpen} onOpenChange={setQrOpen}>
        <DialogContent className="max-w-[min(340px,calc(100vw-32px))] gap-4">
          <DialogHeader className="pr-8">
            <DialogTitle>{t("加入 rCodex 官方交流群")}</DialogTitle>
          </DialogHeader>

          <div className="flex flex-col items-center text-center">
            {qrStatus === "error" ? (
              <div
                role="alert"
                className="flex w-full flex-col items-center gap-2.5 rounded-xl bg-muted px-4 py-6"
              >
                <span className="inline-flex size-9 items-center justify-center rounded-full bg-destructive-soft text-destructive-foreground">
                  <WifiOffIcon className="size-4" />
                </span>
                <span className="text-[13px] font-medium text-foreground">
                  {t("当前网络无法加载二维码")}
                </span>
                <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                  <Button type="button" size="sm" variant="secondary" onClick={handleRetryQr}>
                    <RefreshCwIcon data-icon="inline-start" />
                    <span>{t("重新加载")}</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    nativeButton={false}
                    render={
                      <a
                        href={RCODEX_WEBSITE_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                      />
                    }
                  >
                    <span>{t("前往官网 rcodex.org")}</span>
                    <ExternalLinkIcon data-icon="inline-end" />
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <div
                  className="relative flex size-[220px] items-center justify-center overflow-hidden rounded-xl bg-white p-3 shadow-xs"
                  aria-busy={qrStatus === "loading"}
                >
                  {qrStatus === "loading" && (
                    <Skeleton className="size-full rounded-lg bg-[#efeee9]" />
                  )}
                  <img
                    key={qrCacheBust}
                    src={qrImgSrc}
                    alt={t("rCodex 官方交流群二维码")}
                    onLoad={() => setQrStatus("ready")}
                    onError={() => setQrStatus("error")}
                    draggable={false}
                    className={cn(
                      "size-full rounded-md object-contain",
                      qrStatus === "loading" && "hidden"
                    )}
                  />
                </div>
                <p className="mt-3.5 max-w-[256px] text-xs leading-relaxed text-muted-foreground">
                  {qrStatus === "loading"
                    ? t("正在加载二维码…")
                    : t("微信 / 企业微信扫码加入交流群，咨询部署与使用问题")}
                </p>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* 重启升级二次确认 Dialog */}
      <ConfirmAlertDialog
        open={restartConfirmOpen}
        onOpenChange={setRestartConfirmOpen}
        title={t("立即重启并应用 Gateway 更新")}
        description={t("确定立即重启 Gateway 应用新版本吗？重启期间正在连接的客户端会短暂断开并自动重连。")}
        confirmLabel={t("立即重启")}
        destructive={false}
        pending={acting}
        onConfirm={handleRestart}
      />
    </div>
  )
}
