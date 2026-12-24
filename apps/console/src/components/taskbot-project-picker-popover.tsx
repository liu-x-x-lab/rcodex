import * as React from "react"
import {
  AlertTriangleIcon,
  CheckIcon,
  ChevronDownIcon,
  FolderGit2Icon,
  SearchIcon,
  XIcon,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { useRequestEpoch } from "@/hooks/use-request-epoch"
import {
  gatewayApi,
  isAbortError,
  type TaskBotChatProjectOption,
  type TaskBotEffectiveMemoryProject,
} from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import { getActiveRemoteNode, subscribeRemoteNodeSelection } from "@/lib/remote-node-selection"
import { cn } from "@/lib/utils"

function formatTailRepoPath(fullPath: string): string {
  const normalized = fullPath.trim().replace(/[\\/]+$/, "")
  if (!normalized) return ""
  const parts = normalized.split(/[\\/]/).filter(Boolean)
  if (parts.length <= 2) return normalized
  return `.../${parts.slice(-2).join("/")}`
}

/**
 * 单聊底栏关联项目选择器：
 * - 支持 5 态胶囊呈现（无项目 / 显式绑定 / 工作区默认 / 切换中 / 失效越权）
 * - 首次展开按需拉取已授权项目列表，切远程节点或显式刷新时自动失效缓存
 */
export function TaskBotProjectPickerPopover({
  botId,
  effectiveProject,
  submitting = false,
  disabled = false,
  open: controlledOpen,
  onOpenChange: controlledOnOpenChange,
  cacheVersion = 0,
  onSelectProject,
  onClearProject,
  onProjectsLoaded,
}: {
  botId: string
  effectiveProject?: TaskBotEffectiveMemoryProject
  submitting?: boolean
  disabled?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  cacheVersion?: number
  onSelectProject: (project: TaskBotChatProjectOption) => void
  onClearProject: () => void
  onProjectsLoaded?: (items: TaskBotChatProjectOption[]) => void
}) {
  const { t } = useI18n()
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(false)
  const open = controlledOpen ?? uncontrolledOpen
  const setOpen = React.useCallback(
    (next: boolean) => {
      if (controlledOnOpenChange) {
        controlledOnOpenChange(next)
      } else {
        setUncontrolledOpen(next)
      }
    },
    [controlledOnOpenChange],
  )

  const [query, setQuery] = React.useState("")
  const [loading, setLoading] = React.useState(false)
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const [projects, setProjects] = React.useState<TaskBotChatProjectOption[]>([])
  const [nodeGeneration, setNodeGeneration] = React.useState(0)
  const cacheRef = React.useRef<Map<string, TaskBotChatProjectOption[]>>(new Map())
  const listEpoch = useRequestEpoch()
  const listContainerRef = React.useRef<HTMLDivElement | null>(null)

  React.useEffect(() => {
    return subscribeRemoteNodeSelection(() => {
      cacheRef.current.clear()
      setNodeGeneration((v) => v + 1)
    })
  }, [])

  React.useEffect(() => {
    cacheRef.current.clear()
  }, [cacheVersion])

  React.useEffect(() => {
    setQuery("")
    setLoadError(null)
    listEpoch.cancel()
  }, [botId, listEpoch])

  const cacheKey = React.useMemo(() => {
    const node = getActiveRemoteNode()
    return `${node?.id ?? "local"}:${botId}:${cacheVersion}:${nodeGeneration}`
  }, [botId, cacheVersion, nodeGeneration])

  const loadProjects = React.useCallback(
    async (force = false) => {
      if (!botId) return
      if (!force) {
        const cached = cacheRef.current.get(cacheKey)
        if (cached) {
          setProjects(cached)
          setLoadError(null)
          onProjectsLoaded?.(cached)
          return
        }
      }
      const req = listEpoch.begin()
      setLoading(true)
      setLoadError(null)
      try {
        const res = await gatewayApi.listTaskBotChatProjects(botId, req.signal)
        if (!req.isCurrent()) return
        const items = Array.isArray(res.items) ? res.items : []
        cacheRef.current.set(cacheKey, items)
        setProjects(items)
        onProjectsLoaded?.(items)
      } catch (err) {
        if (isAbortError(err) || !req.isCurrent()) return
        setLoadError(err instanceof Error ? err.message : "加载失败")
      } finally {
        if (req.isCurrent()) setLoading(false)
      }
    },
    [botId, cacheKey, listEpoch, onProjectsLoaded],
  )

  React.useEffect(() => {
    if (!open) return
    setQuery("")
    void loadProjects(false)
  }, [open, loadProjects])

  const filteredProjects = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return projects
    return projects.filter((p) => {
      const name = p.name.toLowerCase()
      const tail = formatTailRepoPath(p.canonicalRepoRoot).toLowerCase()
      const root = p.canonicalRepoRoot.toLowerCase()
      return name.includes(q) || tail.includes(q) || root.includes(q)
    })
  }, [projects, query])

  const effectiveStatus = effectiveProject?.status ?? "none"
  const effectiveSource = effectiveProject?.source ?? "none"
  const activeProjectId = effectiveStatus === "active" ? effectiveProject?.projectId : null
  const displayName =
    effectiveProject?.name || effectiveProject?.projectId || "未选项目"

  let pillAriaLabel = t("选择关联项目，当前未选项目")
  if (submitting) {
    pillAriaLabel = t("正在切换项目")
  } else if (effectiveStatus === "invalid") {
    pillAriaLabel = t("关联项目不可用，点击重新选择")
  } else if (effectiveStatus === "active" && effectiveSource === "bot_workspace") {
    pillAriaLabel = `${t("当前关联项目")}：${displayName}（${t("默认")}）`
  } else if (effectiveStatus === "active") {
    pillAriaLabel = `${t("当前关联项目")}：${displayName}`
  }

  const showSearch = projects.length > 6
  const showClearFooter = effectiveStatus === "active" || effectiveStatus === "invalid"

  const handleListKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return
    const container = listContainerRef.current
    if (!container) return
    const buttons = Array.from(
      container.querySelectorAll<HTMLButtonElement>("button[data-project-option='true']"),
    )
    if (buttons.length === 0) return
    e.preventDefault()
    const currentIdx = buttons.findIndex((btn) => btn === document.activeElement)
    const nextIdx =
      e.key === "ArrowDown"
        ? currentIdx < 0
          ? 0
          : (currentIdx + 1) % buttons.length
        : currentIdx <= 0
          ? buttons.length - 1
          : currentIdx - 1
    buttons[nextIdx]?.focus()
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (submitting || disabled) return
        setOpen(next)
      }}
      modal
    >
      <PopoverTrigger
        render={
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={disabled || submitting}
            aria-label={pillAriaLabel}
            className={cn(
              "h-6 max-w-[116px] sm:max-w-[168px] min-w-0 gap-1.5 px-2 text-xs font-normal",
              submitting
                ? "text-muted-foreground"
                : effectiveStatus === "invalid"
                  ? "border border-warning-border bg-warning-soft text-warning-foreground hover:bg-warning-soft/80 hover:text-warning-foreground"
                  : effectiveStatus === "active"
                    ? "text-foreground font-medium hover:bg-muted/70"
                    : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
            )}
          />
        }
      >
        {submitting ? (
          <>
            <Spinner className="size-3 shrink-0" />
            <span className="min-w-0 truncate">切换中…</span>
          </>
        ) : effectiveStatus === "invalid" ? (
          <>
            <AlertTriangleIcon className="size-3.5 shrink-0 text-warning-foreground" />
            <span className="min-w-0 truncate">项目不可用</span>
            <ChevronDownIcon className="size-3 shrink-0 opacity-70" />
          </>
        ) : effectiveStatus === "active" ? (
          <>
            <FolderGit2Icon className="size-3.5 shrink-0 text-[var(--memory-domain-project-fg)]" />
            <span className="min-w-0 truncate">{displayName}</span>
            <ChevronDownIcon className="size-3 shrink-0 opacity-60" />
          </>
        ) : (
          <>
            <FolderGit2Icon className="size-3.5 shrink-0" />
            <span className="min-w-0 truncate">未选项目</span>
            <ChevronDownIcon className="size-3 shrink-0 opacity-60" />
          </>
        )}
      </PopoverTrigger>

      <PopoverContent
        side="top"
        align="start"
        showBackdrop
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[360px] w-[280px] max-w-[calc(100vw-24px)] flex-col gap-1.5 overflow-hidden rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-md"
      >
        <PopoverClose className="sr-only">关闭项目选择器</PopoverClose>

        {showSearch && (
          <InputGroup className="h-8 shrink-0 rounded-lg bg-muted/60">
            <InputGroupAddon align="inline-start">
              <SearchIcon className="size-3.5" />
            </InputGroupAddon>
            <InputGroupInput
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索项目"
              className="text-xs"
            />
          </InputGroup>
        )}

        <div
          ref={listContainerRef}
          onKeyDown={handleListKeyDown}
          className="min-h-0 flex-1 space-y-0.5 overflow-y-auto"
        >
          {loading ? (
            <div className="space-y-1 p-0.5">
              <Skeleton className="h-9 w-full rounded-lg" />
              <Skeleton className="h-9 w-full rounded-lg" />
              <Skeleton className="h-9 w-full rounded-lg" />
            </div>
          ) : loadError ? (
            <div className="flex flex-col items-center justify-center gap-2 px-3 py-5 text-center">
              <span className="text-xs text-muted-foreground">项目列表加载失败</span>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => void loadProjects(true)}
              >
                重试
              </Button>
            </div>
          ) : projects.length === 0 ? (
            <div className="px-3 py-5 text-center text-xs text-muted-foreground">
              暂无可关联项目
            </div>
          ) : filteredProjects.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-1.5 px-3 py-5 text-center">
              <span className="text-xs text-muted-foreground">未找到匹配项目</span>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => setQuery("")}
              >
                清空搜索
              </Button>
            </div>
          ) : (
            filteredProjects.map((project) => {
              const isSelected = activeProjectId === project.projectId
              const tailPath = formatTailRepoPath(project.canonicalRepoRoot)
              return (
                <button
                  key={project.projectId}
                  type="button"
                  data-project-option="true"
                  onClick={() => {
                    setOpen(false)
                    if (isSelected) return
                    onSelectProject(project)
                  }}
                  className={cn(
                    "flex min-h-10 w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isSelected
                      ? "bg-accent font-medium text-accent-foreground"
                      : "hover:bg-muted/70",
                  )}
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-xs">{project.name}</span>
                      {project.isBotDefaultWorkspace && (
                        <Badge
                          variant="secondary"
                          className="h-4 shrink-0 px-1.5 text-[10px] font-normal"
                        >
                          默认
                        </Badge>
                      )}
                    </div>
                    {tailPath && (
                      <div className="truncate font-mono text-[11px] text-muted-foreground">
                        {tailPath}
                      </div>
                    )}
                  </div>
                  {isSelected && <CheckIcon className="size-3.5 shrink-0" />}
                </button>
              )
            })
          )}
        </div>

        {showClearFooter && (
          <>
            <Separator className="my-0.5" />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-9 w-full justify-start gap-2 px-2.5 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => {
                setOpen(false)
                onClearProject()
              }}
            >
              <XIcon className="size-3.5 shrink-0" />
              <span>清除项目（无项目模式）</span>
            </Button>
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}
