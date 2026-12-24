import * as React from "react"
import {
  ChevronDownIcon,
  ChevronRightIcon,
  FolderGit2Icon,
  GitCommitHorizontalIcon,
  RefreshCwIcon,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { useI18n } from "@/lib/i18n"
import { memoryV2Api, type MemoryRepoMapOverview } from "@/lib/memory-api"
import { formatMemoryRelativeTime } from "./memory-domain-badge"

export function MemoryRepoMapPanel({
  projectId,
  projectName,
}: {
  projectId: string
  projectName?: string
}) {
  const { t } = useI18n()
  const [overview, setOverview] = React.useState<MemoryRepoMapOverview | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [syncing, setSyncing] = React.useState(false)
  const [cooldownSec, setCooldownSec] = React.useState(0)
  const [expanded, setExpanded] = React.useState(false)
  const [activeModuleSlug, setActiveModuleSlug] = React.useState<string | null>(null)
  const [moduleMarkdown, setModuleMarkdown] = React.useState<Record<string, string>>({})
  const [loadingModuleSlug, setLoadingModuleSlug] = React.useState<string | null>(null)

  const loadRepoMap = React.useCallback(async () => {
    setLoading(true)
    try {
      const res = await memoryV2Api.getRepoMap(projectId)
      if ("modules" in res) {
        setOverview(res)
        setCooldownSec(Math.ceil((res.cooldownRemainingMs ?? 0) / 1000))
      }
    } catch {
      setOverview(null)
    } finally {
      setLoading(false)
    }
  }, [projectId])

  React.useEffect(() => {
    setActiveModuleSlug(null)
    void loadRepoMap()
  }, [loadRepoMap])

  React.useEffect(() => {
    if (cooldownSec <= 0) return
    const timer = window.setInterval(() => {
      setCooldownSec((prev) => (prev > 1 ? prev - 1 : 0))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [cooldownSec])

  const handleSync = async () => {
    setSyncing(true)
    try {
      await memoryV2Api.syncRepoMap(projectId, false)
      toast.add({
        title: "项目结构地图已触发同步",
        type: "success",
      })
      setCooldownSec(10)
      await loadRepoMap()
    } catch (error) {
      toast.add({
        title: "同步项目结构失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
    } finally {
      setSyncing(false)
    }
  }

  const handleOpenModule = async (slug: string) => {
    if (activeModuleSlug === slug) {
      setActiveModuleSlug(null)
      return
    }
    setActiveModuleSlug(slug)
    if (moduleMarkdown[slug]) return
    setLoadingModuleSlug(slug)
    try {
      const res = await memoryV2Api.getRepoMap(projectId, slug)
      if ("content" in res) {
        setModuleMarkdown((prev) => ({ ...prev, [slug]: res.content }))
      }
    } catch (error) {
      toast.add({
        title: "加载模块说明失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
    } finally {
      setLoadingModuleSlug(null)
    }
  }

  if (loading) {
    return (
      <Card>
        <CardContent className="py-4 flex items-center gap-2 text-xs text-muted-foreground">
          <Spinner />
          <span>正在读取项目结构地图…</span>
        </CardContent>
      </Card>
    )
  }

  if (!overview) return null

  return (
    <Card>
      <Collapsible open={expanded} onOpenChange={setExpanded}>
        <CardHeader className="py-3.5 px-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <FolderGit2Icon className="size-4 text-[var(--memory-domain-project-fg)] shrink-0" />
              <div className="min-w-0">
                <CardTitle className="text-sm flex items-center gap-2 flex-wrap">
                  <span>{projectName || overview.projectId} 结构地图</span>
                  {overview.behindHead ? (
                    <Badge variant="warning" className="text-[11px] rounded-[5px]">
                      代码已更新，建议同步
                    </Badge>
                  ) : (
                    <Badge variant="success" className="text-[11px] rounded-[5px]">
                      已对齐最新提交
                    </Badge>
                  )}
                </CardTitle>
                <CardDescription className="text-xs truncate">
                  {overview.canonicalRepoRoot} ·{" "}
                  <span className="inline-flex items-center gap-1 font-mono">
                    <GitCommitHorizontalIcon className="size-3" />
                    {overview.lastSyncedCommit ? overview.lastSyncedCommit.slice(0, 7) : "未同步"}
                    {overview.currentHeadCommit ? ` / HEAD ${overview.currentHeadCommit.slice(0, 7)}` : ""}
                  </span>{" "}
                  {" · "}
                  <span>上次同步 {formatMemoryRelativeTime(overview.updatedAt)}</span>
                </CardDescription>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={syncing || overview.syncInProgress || cooldownSec > 0}
                onClick={() => void handleSync()}
              >
                <RefreshCwIcon className={syncing ? "size-3.5 animate-spin" : "size-3.5"} />
                {cooldownSec > 0 ? `冷却中 (${cooldownSec}s)` : "立即增量同步"}
              </Button>
              <CollapsibleTrigger
                render={
                  <Button size="sm" variant="ghost">
                    {expanded ? (
                      <ChevronDownIcon className="size-3.5" />
                    ) : (
                      <ChevronRightIcon className="size-3.5" />
                    )}
                    <span>模块清单 ({overview.modules.length})</span>
                  </Button>
                }
              />
            </div>
          </div>
        </CardHeader>

        <CollapsibleContent>
          <CardContent className="pt-0 pb-4 px-4 space-y-3 border-t border-border/60">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-3">
              {overview.modules.map((mod) => (
                <button
                  key={mod.slug}
                  type="button"
                  onClick={() => void handleOpenModule(mod.slug)}
                  className="text-left rounded-lg border border-border/70 bg-muted/25 hover:bg-accent/40 px-3 py-2 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-foreground truncate">{mod.moduleKey}</span>
                    <Badge variant="secondary" className="text-[11px] shrink-0">
                      {mod.fileCount} 文件
                    </Badge>
                  </div>
                  {mod.sampleFiles.length > 0 && (
                    <p className="text-[11px] text-muted-foreground truncate mt-1 font-mono">
                      {mod.sampleFiles.slice(0, 2).join(", ")}
                    </p>
                  )}
                </button>
              ))}
            </div>

            {activeModuleSlug && (
              <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-2">
                <div className="flex items-center justify-between text-xs font-medium">
                  <span>模块详情：{activeModuleSlug}</span>
                  <Button size="xs" variant="ghost" onClick={() => setActiveModuleSlug(null)}>
                    收起
                  </Button>
                </div>
                {loadingModuleSlug === activeModuleSlug ? (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
                    <Spinner />
                    <span>读取模块摘要中…</span>
                  </div>
                ) : (
                  <pre className="text-xs whitespace-pre-wrap break-words font-mono max-h-60 overflow-auto text-muted-foreground">
                    {moduleMarkdown[activeModuleSlug] || t("暂无更多说明")}
                  </pre>
                )}
              </div>
            )}
          </CardContent>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  )
}
