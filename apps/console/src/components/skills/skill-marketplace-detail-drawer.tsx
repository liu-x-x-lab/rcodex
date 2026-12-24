import { Empty } from "@/components/ui/empty"
import { needsSkillReview } from "@/lib/skill-marketplace-sources"
import * as React from "react"
import {
  AlertTriangleIcon,
  CheckIcon,
  ExternalLinkIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  SparklesIcon,
  UsersIcon,
} from "lucide-react"
import { MarkdownContent } from "@/components/markdown-content"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import type { TaskBot } from "@/lib/gateway-api"
import {
  cancelQueuedSkillInstall,
  useSkillInstallTask,
} from "@/lib/skill-install-queue"
import {
  formatCompactRepoLabel,
  safeExternalHttpsUrl,
  SKILL_MARKETPLACE_CATEGORY_LABELS,
  skillMarketplaceApi,
  type SkillMarketplaceSkillView,
} from "@/lib/skill-marketplace-api"
import { cn } from "@/lib/utils"

interface SkillMarketplaceDetailDrawerProps {
  skill: SkillMarketplaceSkillView | null
  bots: TaskBot[]
  onOpenChange: (open: boolean) => void
  onOpenBindings: (installedSkillId: string) => void
  offline?: boolean
  bindOnly?: boolean
  onInstall: (skill: SkillMarketplaceSkillView, bindBotIds: string[]) => void
  onRequestUpdate: (skill: SkillMarketplaceSkillView) => void
}

export function SkillMarketplaceDetailDrawer({
  skill,
  bots,
  onOpenChange,
  onOpenBindings,
  offline,
  bindOnly,
  onInstall,
  onRequestUpdate,
}: SkillMarketplaceDetailDrawerProps) {
  const [previewMarkdown, setPreviewMarkdown] = React.useState("")
  const [previewSource, setPreviewSource] = React.useState("")
  const [previewRepoUrl, setPreviewRepoUrl] = React.useState<string | null>(null)
  const [attempt, retryPreview] = React.useReducer(n => n + 1, 0)
  const [loadingPreview, setLoadingPreview] = React.useState(false)
  const [assignExpanded, setAssignExpanded] = React.useState(false)
  const [selectedBotIds, setSelectedBotIds] = React.useState<string[]>([])

  const queueTask = useSkillInstallTask(skill?.id ?? "")

  React.useEffect(() => {
    if (!skill) {
      setPreviewMarkdown("")
      setPreviewSource("")
      setPreviewRepoUrl(null)
      setAssignExpanded(false)
      setSelectedBotIds([])
      return
    }

    const controller = new AbortController()
    setLoadingPreview(true)
    setPreviewMarkdown("")

    const fallbackRepo =
      skill.installSpec.type === "git"
        ? safeExternalHttpsUrl(skill.installSpec.repoUrl)
        : safeExternalHttpsUrl(skill.homepageUrl)
    setPreviewRepoUrl(fallbackRepo)

    void skillMarketplaceApi
      .previewSkill(skill.id, controller.signal)
      .then((resp) => {
        if (controller.signal.aborted) return
        setPreviewMarkdown(resp.markdown || skill.previewExcerpt || skill.summary || "")
        setPreviewSource(resp.markdown?.trim() ? resp.source || "remote" : "excerpt_fallback")
        if (resp.repoUrl) {
          setPreviewRepoUrl(safeExternalHttpsUrl(resp.repoUrl) ?? fallbackRepo)
        }
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setPreviewMarkdown(skill.previewExcerpt || skill.summary || "")
        setPreviewSource("excerpt_fallback")
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingPreview(false)
        }
      })

    return () => controller.abort()
  }, [skill, attempt])

  const repoLabel =
    formatCompactRepoLabel(previewRepoUrl) ||
    (skill?.homepageUrl ? formatCompactRepoLabel(skill.homepageUrl) : "")

  const isInstalled = Boolean(skill?.installed) || (!skill?.conflict && queueTask?.status === "completed")
  const isQueued = queueTask?.status === "queued"
  const isInstalling = queueTask?.status === "installing"
  const isFailed = queueTask?.status === "failed"
  const hasUpdate = Boolean(skill?.updateAvailable) && !isQueued && !isInstalling

  const toggleBotId = (botId: string) => {
    setSelectedBotIds((prev) =>
      prev.includes(botId) ? prev.filter((id) => id !== botId) : [...prev, botId]
    )
  }

  const review = skill && needsSkillReview(skill)
  const blocked = Boolean(review && (loadingPreview || !previewMarkdown.trim() || previewSource === "excerpt_fallback"))
  const handleInstallAction = () => {
    if (skill && !blocked && !(offline && skill.trustLevel !== "verified")) onInstall(skill, assignExpanded ? selectedBotIds : [])
  }

  return (
    <Sheet open={Boolean(skill)} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="tonal-form bg-background flex h-full w-full flex-col gap-0 p-0 sm:max-w-[480px]"
      >
        {skill && (
          <>
            <SheetHeader className="shrink-0 gap-2 border-b border-border/70 px-5 pt-4 pb-3.5 pr-12">
              <div className="flex flex-wrap items-center gap-2">
                <SheetTitle className="min-w-0 truncate text-base font-semibold text-foreground">
                  {skill.name}
                </SheetTitle>
                {skill.trustLevel === "verified" ? (
                  <Badge className="h-5 gap-1 border-transparent bg-primary/10 px-1.5 text-[11px] font-medium text-primary">
                    <ShieldCheckIcon className="size-3" />
                    官方精选
                  </Badge>
                ) : (
                  <Badge variant="outline" className="h-5 px-1.5 text-[11px] font-normal">
                    {skill.sourceName || "社区"}
                  </Badge>
                )}
                {skill.categories.slice(0, 2).map((cat) => (
                  <Badge
                    key={cat}
                    variant="secondary"
                    className="h-5 px-1.5 text-[11px] font-normal"
                  >
                    {SKILL_MARKETPLACE_CATEGORY_LABELS[cat] ?? cat}
                  </Badge>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                {previewRepoUrl ? (
                  <a
                    href={previewRepoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[11px] text-foreground/80 underline-offset-2 hover:text-primary hover:underline"
                  >
                    <span>{repoLabel || previewRepoUrl}</span>
                    <ExternalLinkIcon className="size-3" />
                  </a>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px]">
                    <SparklesIcon className="size-3" />
                    内置精选技能
                  </span>
                )}
                {skill.version && (
                  <span className="font-mono text-[11px]">v{skill.version}</span>
                )}
                {Array.isArray(skill.requirements) &&
                  skill.requirements.slice(0, 3).map((req) => (
                    <Badge
                      key={req}
                      variant="outline"
                      className="h-4 px-1.5 text-[10px] font-normal text-muted-foreground"
                    >
                      需 {req}
                    </Badge>
                  ))}
              </div>
            </SheetHeader>

            <ScrollArea className="min-h-0 flex-1">
              <div className="flex flex-col gap-3.5 px-5 py-4">
                {isFailed && queueTask?.error && (
                  <Alert variant="destructive">
                    <AlertTriangleIcon />
                    <AlertDescription className="flex items-center justify-between gap-2 text-xs">
                      <span>{queueTask.error}</span>
                      <Button
                        type="button"
                        size="xs"
                        variant="secondary"
                        disabled={blocked || (offline && skill.trustLevel !== "verified")} onClick={handleInstallAction}
                      >
                        <RefreshCwIcon data-icon="inline-start" className="size-3" />
                        重试
                      </Button>
                    </AlertDescription>
                  </Alert>
                )}

                {skill.trustLevel !== "verified" && (
                  <Alert variant="warning">
                    <AlertTriangleIcon />
                    <AlertDescription className="text-xs">
                      来自社区外部仓库，安装前请确认下方说明
                    </AlertDescription>
                  </Alert>
                )}

                {(skill.hasScripts || Boolean(skill.scriptFiles?.length)) && <Alert variant="warning">
                  <AlertTriangleIcon /><AlertDescription>
                    <span>含可执行脚本，安装前请确认来源可信。</span>
                    <details><summary className="cursor-pointer">查看脚本文件 ({skill.scriptFiles?.length ?? 0})</summary>
                      {skill.scriptFiles?.length ? skill.scriptFiles.map(path => <code key={path} className="block break-all">{path}</code>) : "未提供脚本清单"}
                    </details>
                  </AlertDescription>
                </Alert>}
                {blocked && !loadingPreview && <div role="alert" className="text-xs text-destructive">无法加载完整预览
                  <Button variant="secondary" size="xs" onClick={retryPreview}>重试</Button></div>}
                {loadingPreview ? (
                  <div className="flex flex-col gap-2.5 py-2">
                    <Skeleton className="h-5 w-2/5 rounded-md" />
                    <Skeleton className="h-4 w-full rounded-md" />
                    <Skeleton className="h-4 w-11/12 rounded-md" />
                    <Skeleton className="h-24 w-full rounded-lg" />
                  </div>
                ) : previewMarkdown.trim() ? (
                  <div className="rounded-xl tonal-surface p-4">
                    <MarkdownContent content={previewMarkdown} />
                    {previewSource === "excerpt_fallback" && previewRepoUrl && (
                      <div className="mt-3 border-t border-border/60 pt-2.5 text-xs text-muted-foreground">
                        <a
                          href={previewRepoUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-primary hover:underline"
                        >
                          查看来源仓库完整说明
                          <ExternalLinkIcon className="size-3" />
                        </a>
                      </div>
                    )}
                  </div>
                ) : (
                  <Empty className="tonal-surface border-0 rounded-xl p-4 text-xs text-muted-foreground">
                    {skill.summary}
                  </Empty>
                )}
              </div>
            </ScrollArea>

            {assignExpanded && !isInstalled && (
              <div className="shrink-0 border-t border-border/45 bg-muted/60 px-5 py-3">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-medium text-foreground">安装后同时分配给智能体</span>
                  <span className="text-muted-foreground tabular-nums">
                    已选 {selectedBotIds.length} 位
                  </span>
                </div>
                {bots.length === 0 ? (
                  <p className="text-xs text-muted-foreground">当前暂无可分配智能体</p>
                ) : (
                  <div className="flex max-h-32 flex-col gap-1 overflow-y-auto pr-1">
                    {bots.map((bot) => {
                      const checked = selectedBotIds.includes(bot.id)
                      return (
                        <label
                          key={bot.id}
                          className={cn(
                            "flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs transition-colors",
                            checked
                              ? "border-primary/40 bg-primary/8 text-foreground"
                              : "border-border/60 bg-card text-foreground hover:bg-muted/40"
                          )}
                        >
                          <Checkbox
                            checked={checked}
                            onCheckedChange={() => toggleBotId(bot.id)}
                          />
                          <span className="truncate font-medium">{bot.name}</span>
                        </label>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            <SheetFooter className="shrink-0 flex-row flex-wrap items-center justify-end gap-2 border-t border-border/70 px-5 py-3">
              {isInstalled ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      const targetId = skill.installedSkillId || queueTask?.installedSkillId || skill.id
                      onOpenChange(false)
                      onOpenBindings(targetId)
                    }}
                  >
                    <UsersIcon data-icon="inline-start" className="size-3.5" />
                    分配智能体
                  </Button>
                  {hasUpdate ? (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => onRequestUpdate(skill)}
                    >
                      更新技能
                    </Button>
                  ) : (
                    <Button type="button" size="sm" variant="secondary" disabled>
                      <CheckIcon data-icon="inline-start" className="size-3.5" />
                      已安装
                    </Button>
                  )}
                </>
              ) : isQueued ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => cancelQueuedSkillInstall(skill.id)}
                  >
                    取消排队
                  </Button>
                  <Button type="button" size="sm" disabled>
                    排队中…
                  </Button>
                </>
              ) : isInstalling ? (
                <Button type="button" size="sm" disabled>
                  <Spinner data-icon="inline-start" />
                  正在安装…
                </Button>
              ) : (
                <>
                  {!bindOnly && <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setAssignExpanded((prev) => !prev)}
                  >
                    <UsersIcon data-icon="inline-start" className="size-3.5" />
                    安装并分配…
                  </Button>}
                  <Button type="button" size="sm" disabled={blocked || (offline && skill.trustLevel !== "verified")} onClick={handleInstallAction}>
                    {review ? "确认并安装" : assignExpanded && selectedBotIds.length > 0
                      ? `安装并分配给 ${selectedBotIds.length} 位智能体`
                      : isFailed
                        ? "重试"
                        : "安装"}
                  </Button>
                </>
              )}
            </SheetFooter>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
