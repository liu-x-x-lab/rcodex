import { ConsoleErrorBoundary } from "@/components/console-error-boundary"
import * as React from "react"
import {
  ArrowLeftIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FileDiffIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  RefreshCwIcon,
  SearchIcon,
  WrapTextIcon,
} from "lucide-react"
import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import {
  CodeDiffViewer,
  DiffViewModeToggle,
  useDiffViewPreference,
} from "@/components/code-diff-viewer"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { toast } from "@/components/ui/toast"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useRequestEpoch } from "@/hooks/use-request-epoch"
import { GatewayApiError, isAbortError } from "@/lib/gateway-api"
import { getConsoleDateLocale } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import {
  sessionsApi,
  type WorkspaceGitBranch,
  type WorkspaceGitCommit,
  type WorkspaceGitDiffResponse,
  type WorkspaceGitEntry,
  type WorkspaceGitStatusResponse,
} from "@/lib/sessions-api"

export type GitTab = "changes" | "branches" | "history"

export interface WorkspaceGitInitialSelection {
  tab?: "changes" | "history"
  filePath?: string
  commitHash?: string
}

export interface WorkspaceGitApi {
  gitStatus: (
    workspacePath: string,
    offset?: number,
    limit?: number,
    signal?: AbortSignal
  ) => Promise<WorkspaceGitStatusResponse>
  gitBranches?: (
    workspacePath: string,
    query?: string,
    offset?: number,
    signal?: AbortSignal
  ) => Promise<{
    entries: WorkspaceGitBranch[]
    hasMore?: boolean
    nextOffset?: number
    total?: number
  }>
  gitSwitchBranch?: (
    workspacePath: string,
    ref: string,
    expectedHead?: string
  ) => Promise<{ branch: string }>
  gitHistory: (
    workspacePath: string,
    limit?: number,
    cursor?: string,
    signal?: AbortSignal
  ) => Promise<{
    state: "repository" | "not-repository"
    entries: WorkspaceGitCommit[]
    hasMore?: boolean
    nextCursor?: string | null
  }>
  gitCommitFiles: (
    workspacePath: string,
    commit: string,
    offset?: number,
    signal?: AbortSignal
  ) => Promise<{
    entries: Array<{ path: string; originalPath?: string; status: string }>
    hasMore?: boolean
    nextOffset?: number
    total?: number
  }>
  gitDiff: (params: {
    workspacePath: string
    path: string
    originalPath?: string
    commit?: string
    group?: "staged" | "unstaged" | "untracked"
    cursor?: number
    limit?: number
    snapshotId?: string
    signal?: AbortSignal
  }) => Promise<WorkspaceGitDiffResponse>
}

const MAX_COMMIT_FILES_CACHE = 50
const GIT_DIFF_PAGE_LIMIT = 300

function resolveEntryDiffGroup(
  entry: WorkspaceGitEntry
): "staged" | "unstaged" | "untracked" {
  if (entry.indexStatus === "?" && entry.worktreeStatus === "?") {
    return "untracked"
  }
  if (entry.worktreeStatus && entry.worktreeStatus !== " ") {
    return "unstaged"
  }
  return "staged"
}

function groupEntries(entries: WorkspaceGitEntry[]) {
  const staged: WorkspaceGitEntry[] = []
  const unstaged: WorkspaceGitEntry[] = []
  const untracked: WorkspaceGitEntry[] = []
  for (const e of entries) {
    if (e.indexStatus === "?" && e.worktreeStatus === "?") {
      untracked.push(e)
    } else {
      if (e.indexStatus && e.indexStatus !== " ") staged.push(e)
      if (e.worktreeStatus && e.worktreeStatus !== " ") unstaged.push(e)
    }
  }
  return { staged, unstaged, untracked }
}

function statusBadge(code: string): { label: string; className: string } {
  switch (code) {
    case "A":
    case "?":
      return {
        label: code === "?" ? "U" : "A",
        className: "bg-success/15 text-success",
      }
    case "D":
      return {
        label: "D",
        className: "bg-destructive/15 text-destructive",
      }
    case "R":
    case "C":
      return {
        label: code,
        className: "bg-secondary text-secondary-foreground",
      }
    case "U":
      return {
        label: "!",
        className: "bg-warning/20 text-warning-foreground",
      }
    default:
      return {
        label: "M",
        className: "bg-primary/12 text-primary",
      }
  }
}

function formatCommitDate(iso?: string | null): string {
  if (!iso) return ""
  try {
    return new Date(iso).toLocaleString(getConsoleDateLocale(), {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
  } catch {
    return ""
  }
}

/**
 * 工作区 Git 抽屉：按需加载变更文件与 Diff、分支列表与安全切换、提交历史与单次提交文件 Diff。
 * 支持通过可选 `gitApi`、`readOnly` 与 `initialSelection` 复用至协作群等只读场景。
 */
export function WorkspaceGitSheet({
  open,
  onOpenChange,
  workspacePath,
  initialTab = "changes",
  onBranchSwitched,
  gitApi,
  readOnly = false,
  initialSelection,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspacePath: string
  initialTab?: GitTab
  onBranchSwitched?: (branch: string) => void
  gitApi?: WorkspaceGitApi
  readOnly?: boolean
  initialSelection?: WorkspaceGitInitialSelection | null
}) {
  const api = gitApi ?? sessionsApi
  const resolvedInitialTab: GitTab =
    initialSelection?.tab ?? (initialSelection?.commitHash ? "history" : initialTab)
  const [tab, setTab] = React.useState<GitTab>(resolvedInitialTab)
  const [listCollapsed, setListCollapsed] = React.useState(false)
  const [wrapLines, setWrapLines] = React.useState(false)
  const { effectiveMode: diffMode, setPreference: setDiffMode } = useDiffViewPreference()

  // 状态 & 变更
  const [status, setStatus] = React.useState<WorkspaceGitStatusResponse | null>(null)
  const [loadingStatus, setLoadingStatus] = React.useState(false)
  const [statusError, setStatusError] = React.useState("")

  // 分支
  const [branches, setBranches] = React.useState<WorkspaceGitBranch[]>([])
  const [branchQuery, setBranchQuery] = React.useState("")
  const [loadingBranches, setLoadingBranches] = React.useState(false)
  const [switchingRef, setSwitchingRef] = React.useState("")
  const [pendingSwitchBranch, setPendingSwitchBranch] = React.useState<WorkspaceGitBranch | null>(
    null
  )

  // 提交历史与有界提交文件缓存（最多 50 项，切换工作区时自动清空）
  const [commits, setCommits] = React.useState<WorkspaceGitCommit[]>([])
  const [historyCursor, setHistoryCursor] = React.useState<string | null>(null)
  const [hasMoreHistory, setHasMoreHistory] = React.useState(false)
  const [loadingHistory, setLoadingHistory] = React.useState(false)
  const [expandedCommit, setExpandedCommit] = React.useState<string>("")
  const commitFilesCacheRef = React.useRef<
    Map<string, Array<{ path: string; originalPath?: string; status: string }>>
  >(new Map())
  const [, setCommitFilesVersion] = React.useState(0)
  const [loadingCommitFiles, setLoadingCommitFiles] = React.useState("")

  // 右侧 Diff 视图（单页最多渲染 300 行，避免大 Diff 将数千行铺满 DOM）
  const [activeDiff, setActiveDiff] = React.useState<{
    title: string
    path: string
    originalPath?: string
    group?: "staged" | "unstaged" | "untracked"
    commit?: string
    diff: string
    cursor: number
    nextCursor: number | null
    totalLines: number
    oldLineStart?: number
    newLineStart?: number
    snapshotId?: string
    binary?: boolean
    error?: string
    loading: boolean
  } | null>(null)

  const statusEpoch = useRequestEpoch()
  const branchEpoch = useRequestEpoch()
  const historyEpoch = useRequestEpoch()
  const commitFilesEpoch = useRequestEpoch()
  const diffEpoch = useRequestEpoch()
  const lastWorkspaceRef = React.useRef(workspacePath)
  const lastApiRef = React.useRef(api)
  const appliedSelectionKeyRef = React.useRef("")

  // 切换工作区或适配器时取消所有在途读取并清理旧缓存与视图状态
  React.useEffect(() => {
    if (lastWorkspaceRef.current === workspacePath && lastApiRef.current === api) return
    lastWorkspaceRef.current = workspacePath
    lastApiRef.current = api
    appliedSelectionKeyRef.current = ""
    statusEpoch.cancel()
    branchEpoch.cancel()
    historyEpoch.cancel()
    commitFilesEpoch.cancel()
    diffEpoch.cancel()
    commitFilesCacheRef.current.clear()
    setCommitFilesVersion((v) => v + 1)
    setStatus(null)
    setStatusError("")
    setBranches([])
    setBranchQuery("")
    setCommits([])
    setHistoryCursor(null)
    setHasMoreHistory(false)
    setExpandedCommit("")
    setActiveDiff(null)
    setPendingSwitchBranch(null)
  }, [workspacePath, api, statusEpoch, branchEpoch, historyEpoch, commitFilesEpoch, diffEpoch])

  const loadStatus = React.useCallback(async (): Promise<WorkspaceGitStatusResponse | null> => {
    if (!workspacePath) return null
    const req = statusEpoch.begin()
    setLoadingStatus(true)
    setStatusError("")
    try {
      const resp = await api.gitStatus(workspacePath, 0, 50, req.signal)
      if (!req.isCurrent()) return null
      setStatus(resp)
      return resp
    } catch (err) {
      if (isAbortError(err) || !req.isCurrent()) return null
      setStatusError(err instanceof Error ? err.message : "读取 Git 状态失败")
      return null
    } finally {
      if (req.isCurrent()) setLoadingStatus(false)
    }
  }, [workspacePath, api, statusEpoch])

  const loadBranches = React.useCallback(
    async (q = "") => {
      if (!workspacePath || !api.gitBranches) {
        setBranches([])
        return
      }
      const req = branchEpoch.begin()
      setLoadingBranches(true)
      try {
        const resp = await api.gitBranches(workspacePath, q, 0, req.signal)
        if (!req.isCurrent()) return
        setBranches(Array.isArray(resp.entries) ? resp.entries : [])
      } catch (err) {
        if (isAbortError(err) || !req.isCurrent()) return
        toast.add({
          title: "读取分支列表失败",
          description: err instanceof Error ? err.message : "请稍后重试",
          type: "error",
        })
      } finally {
        if (req.isCurrent()) setLoadingBranches(false)
      }
    },
    [workspacePath, api, branchEpoch]
  )

  const loadHistory = React.useCallback(
    async (cursor = "", append = false) => {
      if (!workspacePath) return
      const req = historyEpoch.begin()
      setLoadingHistory(true)
      try {
        const resp = await api.gitHistory(workspacePath, 20, cursor, req.signal)
        if (!req.isCurrent()) return
        const list = Array.isArray(resp.entries) ? resp.entries : []
        setCommits((prev) => (append ? [...prev, ...list] : list))
        setHasMoreHistory(Boolean(resp.hasMore))
        setHistoryCursor(resp.nextCursor ?? null)
      } catch (err) {
        if (isAbortError(err) || !req.isCurrent()) return
        toast.add({
          title: "读取提交历史失败",
          description: err instanceof Error ? err.message : "请稍后重试",
          type: "error",
        })
      } finally {
        if (req.isCurrent()) setLoadingHistory(false)
      }
    },
    [workspacePath, api, historyEpoch]
  )

  const ensureCommitFilesLoaded = React.useCallback(
    async (
      hash: string
    ): Promise<Array<{ path: string; originalPath?: string; status: string }> | null> => {
      const cached = commitFilesCacheRef.current.get(hash)
      if (cached) {
        // LRU 刷新访问顺序
        commitFilesCacheRef.current.delete(hash)
        commitFilesCacheRef.current.set(hash, cached)
        return cached
      }
      const req = commitFilesEpoch.begin()
      setLoadingCommitFiles(hash)
      try {
        const resp = await api.gitCommitFiles(workspacePath, hash, 0, req.signal)
        if (!req.isCurrent()) return null
        const entries = Array.isArray(resp.entries) ? resp.entries : []
        commitFilesCacheRef.current.set(hash, entries)
        // 限制最多 50 项缓存，按最久未使用淘汰
        while (commitFilesCacheRef.current.size > MAX_COMMIT_FILES_CACHE) {
          const oldest = commitFilesCacheRef.current.keys().next().value
          if (!oldest) break
          commitFilesCacheRef.current.delete(oldest)
        }
        setCommitFilesVersion((v) => v + 1)
        return entries
      } catch (err) {
        if (isAbortError(err) || !req.isCurrent()) return null
        toast.add({
          title: "读取提交文件失败",
          description: err instanceof Error ? err.message : "请稍后重试",
          type: "error",
        })
        return null
      } finally {
        if (req.isCurrent()) setLoadingCommitFiles("")
      }
    },
    [workspacePath, api, commitFilesEpoch]
  )

  const openGitDiff = React.useCallback(
    async (opts: {
      path: string
      originalPath?: string
      group?: "staged" | "unstaged" | "untracked"
      commit?: string
      title: string
      cursor?: number
      snapshotId?: string
    }) => {
      if (!workspacePath) return
      const req = diffEpoch.begin()
      const targetCursor = Math.max(0, Math.floor(opts.cursor ?? 0))
      setActiveDiff((prev) => ({
        title: opts.title,
        path: opts.path,
        originalPath: opts.originalPath,
        group: opts.group,
        commit: opts.commit,
        diff:
          prev &&
          prev.path === opts.path &&
          prev.group === opts.group &&
          prev.commit === opts.commit
            ? prev.diff
            : "",
        cursor: targetCursor,
        nextCursor: null,
        totalLines: prev?.totalLines ?? 0,
        oldLineStart: undefined,
        newLineStart: undefined,
        snapshotId: opts.snapshotId,
        binary: false,
        error: undefined,
        loading: true,
      }))
      try {
        const resp = await api.gitDiff({
          workspacePath,
          path: opts.path,
          originalPath: opts.originalPath,
          group: opts.group,
          commit: opts.commit,
          cursor: targetCursor,
          limit: GIT_DIFF_PAGE_LIMIT,
          snapshotId: targetCursor > 0 ? opts.snapshotId : undefined,
          signal: req.signal,
        })
        if (!req.isCurrent()) return
        setActiveDiff({
          title: opts.title,
          path: opts.path,
          originalPath: opts.originalPath,
          group: opts.group,
          commit: opts.commit,
          diff: resp.diff,
          cursor: targetCursor,
          nextCursor: resp.nextCursor ?? null,
          totalLines: resp.totalLines ?? 0,
          oldLineStart: resp.oldLineStart,
          newLineStart: resp.newLineStart,
          snapshotId: resp.snapshotId,
          binary: resp.binary,
          loading: false,
        })
      } catch (err) {
        if (isAbortError(err) || !req.isCurrent()) return
        const isStaleSnapshot =
          err instanceof GatewayApiError &&
          (err.code === "workspace_git_changed" || err.status === 409)
        setActiveDiff((prev) =>
          prev
            ? {
                ...prev,
                error: isStaleSnapshot
                  ? "文件差异已发生变化，请重新从第 1 页加载。"
                  : err instanceof Error
                    ? err.message
                    : "读取 Diff 失败",
                loading: false,
              }
            : null
        )
      }
    },
    [workspacePath, api, diffEpoch]
  )

  React.useEffect(() => {
    if (!open || !workspacePath) {
      appliedSelectionKeyRef.current = ""
      statusEpoch.cancel()
      branchEpoch.cancel()
      historyEpoch.cancel()
      commitFilesEpoch.cancel()
      diffEpoch.cancel()
      return
    }
    const targetTab: GitTab =
      initialSelection?.tab ?? (initialSelection?.commitHash ? "history" : initialTab)
    const targetCommit = initialSelection?.commitHash?.trim() || ""
    const targetFile = initialSelection?.filePath?.trim() || ""
    const selectionKey = `${workspacePath}\0${targetTab}\0${targetCommit}\0${targetFile}`
    if (appliedSelectionKeyRef.current === selectionKey) return
    appliedSelectionKeyRef.current = selectionKey

    setTab(targetTab)
    setActiveDiff(null)
    const statusPromise = loadStatus()

    if (targetCommit) {
      setExpandedCommit(targetCommit)
      void loadHistory("", false)
      void (async () => {
        const files = await ensureCommitFilesLoaded(targetCommit)
        if (!files || !targetFile) return
        const matched = files.find(
          (f) => f.path === targetFile || f.originalPath === targetFile
        )
        const resolvedPath = matched?.path ?? targetFile
        void openGitDiff({
          path: resolvedPath,
          originalPath: matched?.originalPath,
          commit: targetCommit,
          title: `${targetCommit.slice(0, 7)} · ${resolvedPath}`,
        })
      })()
      return
    }

    if (targetFile && targetTab === "changes") {
      void statusPromise.then((resp) => {
        if (!resp || resp.state !== "repository") return
        const matched = resp.entries.find(
          (e) => e.path === targetFile || e.originalPath === targetFile
        )
        if (!matched) return
        const group = resolveEntryDiffGroup(matched)
        const groupLabel =
          group === "untracked" ? "未跟踪" : group === "staged" ? "已暂存" : "未暂存"
        void openGitDiff({
          path: matched.path,
          originalPath: matched.originalPath,
          group,
          title: `${groupLabel} · ${matched.path}`,
        })
      })
    }
  }, [
    open,
    workspacePath,
    initialTab,
    initialSelection?.tab,
    initialSelection?.commitHash,
    initialSelection?.filePath,
    loadStatus,
    loadHistory,
    ensureCommitFilesLoaded,
    openGitDiff,
    statusEpoch,
    branchEpoch,
    historyEpoch,
    commitFilesEpoch,
    diffEpoch,
  ])

  React.useEffect(() => {
    if (!open || !workspacePath) return
    if (tab === "history" && commits.length === 0) void loadHistory("", false)
  }, [open, workspacePath, tab, commits.length, loadHistory])

  React.useEffect(() => {
    if (!open || !workspacePath || tab !== "branches") return
    const t = window.setTimeout(() => void loadBranches(branchQuery), 220)
    return () => window.clearTimeout(t)
  }, [open, workspacePath, tab, branchQuery, loadBranches])

  function handleSwitchBranch(branch: WorkspaceGitBranch) {
    if (readOnly || !api.gitSwitchBranch) return
    if (branch.current || branch.occupied || switchingRef) return
    setPendingSwitchBranch(branch)
  }

  async function confirmSwitchBranch() {
    if (readOnly || !api.gitSwitchBranch) return
    const branch = pendingSwitchBranch
    if (!branch || branch.current || branch.occupied || switchingRef) return
    setSwitchingRef(branch.ref)
    try {
      const resp = await api.gitSwitchBranch(
        workspacePath,
        branch.ref,
        status?.commit?.hash
      )
      setPendingSwitchBranch(null)
      toast.add({ title: `已切换到分支 ${resp.branch}`, type: "success" })
      onBranchSwitched?.(resp.branch)
      commitFilesCacheRef.current.clear()
      setCommitFilesVersion((v) => v + 1)
      setCommits([])
      setExpandedCommit("")
      setActiveDiff(null)
      await Promise.all([loadStatus(), loadBranches(branchQuery)])
    } catch (err) {
      toast.add({
        title: "切换分支失败",
        description: err instanceof Error ? err.message : "请先处理冲突或未提交改动",
        type: "error",
      })
    } finally {
      setSwitchingRef("")
    }
  }

  async function toggleCommitExpand(hash: string) {
    if (expandedCommit === hash) {
      setExpandedCommit("")
      return
    }
    setExpandedCommit(hash)
    await ensureCommitFilesLoaded(hash)
  }

  const grouped = React.useMemo(
    () => groupEntries(status?.entries || []),
    [status?.entries]
  )
  const totalChanges =
    (status?.counts?.staged ?? grouped.staged.length) +
    (status?.counts?.unstaged ?? grouped.unstaged.length) +
    (status?.counts?.untracked ?? grouped.untracked.length)

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-[min(96vw,90rem)] gap-0 p-0 sm:max-w-[90rem]">
        {/* 紧凑单区顶栏：分支、Tab 与图标工具栏合一，消除顶部无效空间 */}
        <SheetHeader className="shrink-0 gap-2 border-b border-border/60 px-4 py-3 pr-12">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <GitBranchIcon className="size-4 shrink-0 text-primary" />
              <SheetTitle className="truncate text-sm">
                {status?.branch
                  ? status.branch
                  : status?.detached
                    ? `HEAD (${status.commit?.shortHash || "detached"})`
                    : "工作区 Git"}
              </SheetTitle>
              {status?.commit?.shortHash && (
                <Badge variant="outline" className="h-5 font-mono text-[10px]">
                  {status.commit.shortHash}
                </Badge>
              )}
              {readOnly && (
                <Badge variant="secondary" className="h-5 text-[10px]">
                  只读
                </Badge>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-0.5">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant={listCollapsed ? "secondary" : "ghost"}
                      aria-label={listCollapsed ? "展开文件列表" : "收起文件列表"}
                      className="hidden md:inline-flex"
                      onClick={() => setListCollapsed((v) => !v)}
                    />
                  }
                >
                  {listCollapsed ? <PanelLeftOpenIcon /> : <PanelLeftCloseIcon />}
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  {listCollapsed ? "展开左侧列表" : "收起左侧列表（专注看代码）"}
                </TooltipContent>
              </Tooltip>

              {activeDiff && (
                <>
                  <DiffViewModeToggle mode={diffMode} onChange={setDiffMode} className="mr-1" />
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          size="icon-xs"
                          variant={wrapLines ? "secondary" : "ghost"}
                          aria-label={wrapLines ? "关闭自动换行" : "开启自动换行"}
                          onClick={() => setWrapLines((v) => !v)}
                        />
                      }
                    >
                      <WrapTextIcon />
                    </TooltipTrigger>
                    <TooltipContent side="bottom">
                      {wrapLines ? "关闭自动换行（横向滚动）" : "开启自动换行"}
                    </TooltipContent>
                  </Tooltip>
                </>
              )}

              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label="刷新 Git 状态"
                      disabled={loadingStatus || loadingBranches || loadingHistory}
                      onClick={() => {
                        void loadStatus()
                        if (tab === "branches") void loadBranches(branchQuery)
                        if (tab === "history") void loadHistory("", false)
                      }}
                    />
                  }
                >
                  {loadingStatus || loadingBranches || loadingHistory ? (
                    <Spinner />
                  ) : (
                    <RefreshCwIcon />
                  )}
                </TooltipTrigger>
                <TooltipContent side="bottom">刷新</TooltipContent>
              </Tooltip>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <Tabs value={tab} onValueChange={(v) => setTab(v as GitTab)}>
              <TabsList>
                <TabsTrigger value="changes">变更 ({totalChanges})</TabsTrigger>
                <TabsTrigger value="branches">分支</TabsTrigger>
                <TabsTrigger value="history">历史</TabsTrigger>
              </TabsList>
            </Tabs>
            <SheetDescription className="min-w-0 truncate font-mono text-xs">
              {workspacePath}
            </SheetDescription>
          </div>
        </SheetHeader>

        <ConsoleErrorBoundary
          scope="panel"
          variant="panel"
          resetKeys={[open, workspacePath, tab]}
          fallbackActionLabel="关闭"
          onFallbackAction={() => onOpenChange(false)}
        >
        {status?.state === "not-repository" ? (
          <Empty className="m-auto border-0">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <GitBranchIcon />
              </EmptyMedia>
              <EmptyTitle className="text-sm">当前工作区目录不是 Git 仓库</EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : statusError ? (
          <Empty className="m-auto border-0">
            <EmptyHeader>
              <EmptyTitle className="text-xs text-destructive">{statusError}</EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : (
          <div
            className={cn(
              "grid min-h-0 flex-1",
              listCollapsed ? "grid-cols-1" : "md:grid-cols-[280px_minmax(0,1fr)]"
            )}
          >
            {/* 左列：按 Tab 展示变更文件 / 分支列表 / 提交历史（窄屏查看 Diff 时自动收起列表） */}
            <div
              className={cn(
                "min-h-0 flex-col border-border/60 md:border-r",
                listCollapsed ? "hidden" : activeDiff ? "hidden md:flex" : "flex"
              )}
            >
              {tab === "changes" && (
                <ScrollArea className="min-h-0 flex-1 p-2">
                  {loadingStatus && !status ? (
                    <div className="flex items-center justify-center py-12">
                      <Spinner />
                    </div>
                  ) : totalChanges === 0 ? (
                    <Empty className="border-0 py-10">
                      <EmptyHeader>
                        <EmptyTitle className="text-xs text-muted-foreground">
                          工作区干净，暂无未提交变更
                        </EmptyTitle>
                      </EmptyHeader>
                    </Empty>
                  ) : (
                    <div className="flex flex-col gap-3 pb-2">
                      {(
                        [
                          ["staged", "已暂存", grouped.staged],
                          ["unstaged", "未暂存", grouped.unstaged],
                          ["untracked", "未跟踪", grouped.untracked],
                        ] as const
                      ).map(([groupKey, label, list]) =>
                        list.length > 0 ? (
                          <div key={groupKey} className="flex flex-col gap-0.5">
                            <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
                              {label} ({list.length})
                            </div>
                            {list.map((entry) => {
                              const code =
                                groupKey === "untracked"
                                  ? "?"
                                  : groupKey === "staged"
                                    ? entry.indexStatus
                                    : entry.worktreeStatus
                              const badge = statusBadge(code)
                              const selected =
                                activeDiff?.path === entry.path && activeDiff?.group === groupKey
                              return (
                                <button
                                  key={`${groupKey}:${entry.path}`}
                                  type="button"
                                  onClick={() =>
                                    openGitDiff({
                                      path: entry.path,
                                      originalPath: entry.originalPath,
                                      group: groupKey,
                                      title: `${label} · ${entry.path}`,
                                    })
                                  }
                                  className={cn(
                                    "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors",
                                    selected
                                      ? "bg-accent font-medium text-accent-foreground"
                                      : "hover:bg-accent/55"
                                  )}
                                >
                                  <span
                                    className={cn(
                                      "inline-flex size-4 shrink-0 items-center justify-center rounded text-[10px] font-bold",
                                      badge.className
                                    )}
                                  >
                                    {badge.label}
                                  </span>
                                  <span className="min-w-0 flex-1 truncate font-mono">
                                    {entry.path}
                                  </span>
                                </button>
                              )
                            })}
                          </div>
                        ) : null
                      )}
                    </div>
                  )}
                </ScrollArea>
              )}

              {tab === "branches" && (
                <div className="flex min-h-0 flex-1 flex-col gap-2 p-2">
                  <InputGroup className="h-8 shrink-0">
                    <InputGroupAddon align="inline-start">
                      <SearchIcon className="size-3.5" />
                    </InputGroupAddon>
                    <InputGroupInput
                      value={branchQuery}
                      onChange={(e) => setBranchQuery(e.target.value)}
                      placeholder="搜索本地或远端分支…"
                      className="text-xs"
                    />
                  </InputGroup>
                  <ScrollArea className="min-h-0 flex-1">
                    {loadingBranches ? (
                      <div className="flex items-center justify-center py-10">
                        <Spinner />
                      </div>
                    ) : branches.length === 0 ? (
                      <Empty className="border-0 py-8">
                        <EmptyHeader>
                          <EmptyTitle className="text-xs text-muted-foreground">无匹配分支</EmptyTitle>
                        </EmptyHeader>
                      </Empty>
                    ) : (
                      <div className="flex flex-col gap-1 pb-2">
                        {branches.map((b) => {
                          const switching = switchingRef === b.ref
                          const canSwitch = !readOnly && Boolean(api.gitSwitchBranch)
                          return (
                            <button
                              key={b.ref}
                              type="button"
                              disabled={!canSwitch || b.current || b.occupied || Boolean(switchingRef)}
                              onClick={() => handleSwitchBranch(b)}
                              className={cn(
                                "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
                                b.current
                                  ? "bg-accent font-medium text-accent-foreground"
                                  : canSwitch
                                    ? "hover:bg-accent/55 disabled:opacity-55"
                                    : "cursor-default text-foreground/85"
                              )}
                            >
                              <div className="flex min-w-0 items-center gap-1.5">
                                <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground" />
                                <span className="truncate font-mono">{b.name}</span>
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                {b.remote && (
                                  <Badge variant="outline" className="h-4 px-1 text-[10px]">
                                    remote
                                  </Badge>
                                )}
                                {b.occupied && (
                                  <Badge variant="outline" className="h-4 px-1 text-[10px]">
                                    占用中
                                  </Badge>
                                )}
                                {switching && <Spinner className="size-3" />}
                                {b.current && <CheckIcon className="size-3.5 text-primary" />}
                              </div>
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </ScrollArea>
                </div>
              )}

              {tab === "history" && (
                <ScrollArea className="min-h-0 flex-1 p-2">
                  {loadingHistory && commits.length === 0 ? (
                    <div className="flex items-center justify-center py-12">
                      <Spinner />
                    </div>
                  ) : commits.length === 0 ? (
                    <Empty className="border-0 py-10">
                      <EmptyHeader>
                        <EmptyTitle className="text-xs text-muted-foreground">暂无提交历史</EmptyTitle>
                      </EmptyHeader>
                    </Empty>
                  ) : (
                    <div className="flex flex-col gap-1 pb-2">
                      {commits.map((c) => {
                        const expanded = expandedCommit === c.hash
                        const files = commitFilesCacheRef.current.get(c.hash) || []
                        return (
                          <div key={c.hash} className="flex flex-col gap-1">
                            <button
                              type="button"
                              onClick={() => toggleCommitExpand(c.hash)}
                              className={cn(
                                "flex w-full items-start gap-1.5 rounded-lg px-2 py-2 text-left text-xs transition-colors",
                                expanded ? "bg-accent/70" : "hover:bg-accent/45"
                              )}
                            >
                              <ChevronRightIcon
                                className={cn(
                                  "mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform",
                                  expanded && "rotate-90"
                                )}
                              />
                              <div className="min-w-0 flex-1">
                                <div className="line-clamp-2 font-medium text-foreground">
                                  {c.subject}
                                </div>
                                <div className="mt-0.5 flex items-center gap-2 font-mono text-[10px] text-muted-foreground">
                                  <span>{c.shortHash}</span>
                                  {c.committedAt && <span>{formatCommitDate(c.committedAt)}</span>}
                                </div>
                              </div>
                            </button>

                            {expanded && (
                              <div className="ml-4 flex flex-col gap-0.5 border-l border-border/60 pl-2">
                                {loadingCommitFiles === c.hash ? (
                                  <div className="py-2 text-[11px] text-muted-foreground">
                                    读取提交文件…
                                  </div>
                                ) : files.length === 0 ? (
                                  <div className="py-2 text-[11px] text-muted-foreground">
                                    本次提交无文件变更
                                  </div>
                                ) : (
                                  files.map((f) => {
                                    const badge = statusBadge(f.status)
                                    const selected =
                                      activeDiff?.commit === c.hash && activeDiff?.path === f.path
                                    return (
                                      <button
                                        key={`${c.hash}:${f.path}`}
                                        type="button"
                                        onClick={() =>
                                          openGitDiff({
                                            path: f.path,
                                            originalPath: f.originalPath,
                                            commit: c.hash,
                                            title: `${c.shortHash} · ${f.path}`,
                                          })
                                        }
                                        className={cn(
                                          "flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-[11px] transition-colors",
                                          selected
                                            ? "bg-accent font-medium text-accent-foreground"
                                            : "hover:bg-accent/55"
                                        )}
                                      >
                                        <span
                                          className={cn(
                                            "inline-flex size-4 shrink-0 items-center justify-center rounded text-[10px] font-bold",
                                            badge.className
                                          )}
                                        >
                                          {badge.label}
                                        </span>
                                        <span className="min-w-0 flex-1 truncate font-mono">
                                          {f.path}
                                        </span>
                                      </button>
                                    )
                                  })
                                )}
                              </div>
                            )}
                          </div>
                        )
                      })}

                      {hasMoreHistory && historyCursor && (
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          disabled={loadingHistory}
                          onClick={() => loadHistory(historyCursor, true)}
                          className="mx-auto mt-1"
                        >
                          {loadingHistory && <Spinner data-icon="inline-start" />}
                          加载更多
                        </Button>
                      )}
                    </div>
                  )}
                </ScrollArea>
              )}
            </div>

            {/* 右列：完整宽度 Unified Diff 预览区（支持横纵双滚动与图标翻页） */}
            <div
              className={cn(
                "min-h-0 min-w-0 flex-col bg-muted/20",
                activeDiff || listCollapsed ? "flex" : "hidden md:flex"
              )}
            >
              {!activeDiff ? (
                <Empty className="m-auto border-0">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      {tab === "history" ? <GitCommitHorizontalIcon /> : <FileDiffIcon />}
                    </EmptyMedia>
                    <EmptyTitle className="text-sm">
                      {tab === "branches"
                        ? readOnly
                          ? "工作区分支（只读）"
                          : "管理工作区分支"
                        : "选择左侧文件查看差异"}
                    </EmptyTitle>
                    <EmptyDescription className="text-xs">
                      {tab === "branches"
                        ? readOnly
                          ? "当前为只读模式，仅支持查看分支列表，不可切换分支。"
                          : "点击左侧分支可直接切换（保留本地改动保护）。"
                        : "支持横纵滚动查看完整代码差异。"}
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                <>
                  <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-background/80 px-3 py-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="ghost"
                              className="md:hidden"
                              aria-label="返回文件列表"
                              onClick={() => setActiveDiff(null)}
                            />
                          }
                        >
                          <ArrowLeftIcon />
                        </TooltipTrigger>
                        <TooltipContent side="bottom">返回文件列表</TooltipContent>
                      </Tooltip>
                      <span className="truncate font-mono text-xs font-medium">
                        {activeDiff.title}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground tabular-nums">
                      {activeDiff.totalLines > 0 && !activeDiff.binary && (
                        <span>
                          {activeDiff.cursor + 1}–
                          {Math.min(
                            activeDiff.totalLines,
                            activeDiff.cursor + GIT_DIFF_PAGE_LIMIT
                          )}
                          /{activeDiff.totalLines} 行
                        </span>
                      )}
                      {!activeDiff.binary &&
                        !activeDiff.error &&
                        (activeDiff.cursor > 0 || activeDiff.nextCursor !== null) && (
                          <div className="flex items-center gap-0.5">
                            <Tooltip>
                              <TooltipTrigger
                                render={
                                  <Button
                                    type="button"
                                    size="icon-xs"
                                    variant="ghost"
                                    aria-label="上一页"
                                    disabled={activeDiff.loading || activeDiff.cursor <= 0}
                                    onClick={() =>
                                      openGitDiff({
                                        path: activeDiff.path,
                                        originalPath: activeDiff.originalPath,
                                        group: activeDiff.group,
                                        commit: activeDiff.commit,
                                        title: activeDiff.title,
                                        cursor: Math.max(0, activeDiff.cursor - GIT_DIFF_PAGE_LIMIT),
                                        snapshotId: activeDiff.snapshotId,
                                      })
                                    }
                                  />
                                }
                              >
                                <ChevronLeftIcon />
                              </TooltipTrigger>
                              <TooltipContent side="bottom">上一页</TooltipContent>
                            </Tooltip>
                            <Tooltip>
                              <TooltipTrigger
                                render={
                                  <Button
                                    type="button"
                                    size="icon-xs"
                                    variant="ghost"
                                    aria-label="下一页"
                                    disabled={activeDiff.loading || activeDiff.nextCursor === null}
                                    onClick={() =>
                                      openGitDiff({
                                        path: activeDiff.path,
                                        originalPath: activeDiff.originalPath,
                                        group: activeDiff.group,
                                        commit: activeDiff.commit,
                                        title: activeDiff.title,
                                        cursor: activeDiff.nextCursor ?? 0,
                                        snapshotId: activeDiff.snapshotId,
                                      })
                                    }
                                  />
                                }
                              >
                                <ChevronRightIcon />
                              </TooltipTrigger>
                              <TooltipContent side="bottom">下一页</TooltipContent>
                            </Tooltip>
                          </div>
                        )}
                      {activeDiff.loading && <Spinner className="size-3.5" />}
                    </div>
                  </div>
                  <ScrollArea horizontal className="min-h-0 flex-1">
                    {activeDiff.error ? (
                      <div className="flex flex-col items-center gap-2 py-12 text-center text-xs text-destructive">
                        <span>{activeDiff.error}</span>
                        <Button
                          type="button"
                          size="xs"
                          variant="secondary"
                          onClick={() =>
                            openGitDiff({
                              path: activeDiff.path,
                              originalPath: activeDiff.originalPath,
                              group: activeDiff.group,
                              commit: activeDiff.commit,
                              title: activeDiff.title,
                              cursor: 0,
                            })
                          }
                        >
                          重新加载
                        </Button>
                      </div>
                    ) : activeDiff.binary ? (
                      <Empty className="border-0 py-12">
                        <EmptyHeader>
                          <EmptyTitle className="text-xs text-muted-foreground">
                            二进制文件，不以文本方式渲染差异
                          </EmptyTitle>
                        </EmptyHeader>
                      </Empty>
                    ) : !activeDiff.diff && !activeDiff.loading ? (
                      <Empty className="border-0 py-12">
                        <EmptyHeader>
                          <EmptyTitle className="text-xs text-muted-foreground">
                            暂无可显示的文本差异
                          </EmptyTitle>
                        </EmptyHeader>
                      </Empty>
                    ) : (
                      <CodeDiffViewer
                        diff={activeDiff.diff}
                        cursor={activeDiff.cursor}
                        oldLineStart={activeDiff.oldLineStart}
                        newLineStart={activeDiff.newLineStart}
                        maxLines={GIT_DIFF_PAGE_LIMIT}
                        mode={diffMode}
                        wrapLines={wrapLines}
                      />
                    )}
                  </ScrollArea>
                </>
              )}
            </div>
          </div>
        )}
        </ConsoleErrorBoundary>
      </SheetContent>

      {!readOnly && api.gitSwitchBranch && (
        <ConfirmAlertDialog
          open={Boolean(pendingSwitchBranch)}
          onOpenChange={(open) => !open && setPendingSwitchBranch(null)}
          title="切换 Git 分支"
          description={
            pendingSwitchBranch
              ? `确定切换到分支「${pendingSwitchBranch.name}」吗？该操作不会强行丢弃本地未提交改动。`
              : ""
          }
          confirmLabel="确认切换"
          destructive={false}
          pending={Boolean(switchingRef)}
          onConfirm={confirmSwitchBranch}
        />
      )}
    </Sheet>
  )
}
