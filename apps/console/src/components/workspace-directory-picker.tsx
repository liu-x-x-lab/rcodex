import * as React from "react"
import { ArrowLeftIcon, FolderIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import {
  directoryQuery,
  filterDirectories,
} from "@/lib/workspace-directory-filter"
import { sessionsApi } from "@/lib/sessions-api"
import {
  authorizeWorkspaceSelection,
  isPathCoveredByRoots,
} from "@/lib/workspace-root-coverage"

type DirectoryPage = Awaited<ReturnType<typeof sessionsApi.listHostDir>>

export function WorkspaceDirectoryPicker({
  initialPath,
  onSelect,
  onAuthorizingChange,
  authorizeOnSelect = true,
}: {
  initialPath: string
  onSelect: (path: string) => void
  onAuthorizingChange: (busy: boolean) => void
  authorizeOnSelect?: boolean
}) {
  const [startPath] = React.useState(() =>
    initialPath.trim() ? initialPath : ""
  )
  const request = React.useRef(0)
  const submitting = React.useRef(false)
  const [roots, setRoots] = React.useState<string[]>([])
  const [page, setPage] = React.useState<DirectoryPage | null>(null)
  const [address, setAddress] = React.useState(startPath)
  const [gettingRoots, setGettingRoots] = React.useState(true)
  const [loading, setLoading] = React.useState(true)
  const [authorizing, setAuthorizing] = React.useState(false)
  const [error, setError] = React.useState<{
    title: string
    detail?: string
  } | null>(null)

  const browse = React.useCallback(
    async (target: string, fallback?: string) => {
      if (submitting.current) return
      const id = request.current + 1
      request.current = id
      setPage(null)
      setAddress(target)
      setError(null)
      setLoading(true)
      // 快捷切换目录或关闭后，较早的响应不能覆盖新地址或回填已关闭的表单。
      for (const path of new Set([target, ...(fallback ? [fallback] : [])])) {
        try {
          const result = await sessionsApi.listHostDir(path, true, {
            allowOutsideRoots: true,
          })
          if (id !== request.current) return
          const canonical = result.path || path
          setAddress((editing) => (editing === target ? canonical : editing))
          setPage({ ...result, path: canonical })
          if (path !== target)
            toast.add({
              title: "原路径不可浏览，已定位至授权根目录",
              type: "warning",
            })
          break
        } catch (err) {
          if (id !== request.current) return
          if (path === target && fallback && fallback !== target) continue
          setError({
            title: "无法浏览该目录",
            detail: err instanceof Error ? err.message : undefined,
          })
        }
      }
      setLoading(false)
    },
    []
  )

  React.useEffect(() => {
    let closed = false
    async function open() {
      let defaultRoot = ""
      try {
        const result = await sessionsApi.listFilesystemRoots()
        if (closed) return
        const allowed =
          result.roots || result.allowedRoots || result.configuredRoots || []
        setRoots(allowed)
        defaultRoot = result.defaultRoot || allowed[0] || ""
      } catch (err) {
        if (closed) return
        toast.add({
          title: "无法读取授权目录",
          description: err instanceof Error ? err.message : undefined,
          type: "error",
        })
      }
      setGettingRoots(false)
      await browse(startPath || defaultRoot || "/", defaultRoot)
    }
    void open()
    return () => {
      closed = true
      request.current++
      onAuthorizingChange(false)
    }
  }, [browse, onAuthorizingChange, startPath])

  const current = page?.path || ""
  const { keyword, absolute, canSelectCurrent } = directoryQuery(
    current,
    address
  )
  const dirs = React.useMemo(
    () => filterDirectories(page?.entries ?? [], keyword),
    [page, keyword]
  )
  const destination = absolute ? address : keyword ? dirs[0]?.path : undefined

  function jump() {
    if (destination) void browse(destination)
  }

  const covered =
    page?.isWithinAllowedRoots ?? isPathCoveredByRoots(current, roots)

  const select = React.useCallback(
    async (target: string) => {
      if (!page || submitting.current || loading) return
      if (!authorizeOnSelect) {
        onSelect(target || current)
        return
      }
      const id = request.current
      submitting.current = true
      setAuthorizing(true)
      onAuthorizingChange(true)
      setError(null)
      try {
        const result = await authorizeWorkspaceSelection(
          {
            target,
            currentPath: current,
            isWithinAllowedRoots: page.isWithinAllowedRoots,
            roots,
          },
          sessionsApi.addFilesystemRoot
        )
        if (id !== request.current) return
        if (result.added) {
          setRoots(result.roots)
          toast.add({
            title: "已自动加入可授权工作区",
            description: result.path,
            type: "success",
          })
        }
        onSelect(result.path)
      } catch (err) {
        if (id === request.current) {
          setError({
            title: "目录授权失败",
            detail: err instanceof Error ? err.message : undefined,
          })
        }
      } finally {
        submitting.current = false
        if (id === request.current) {
          setAuthorizing(false)
          onAuthorizingChange(false)
        }
      }
    },
    [
      page,
      loading,
      current,
      roots,
      onSelect,
      onAuthorizingChange,
      authorizeOnSelect,
    ]
  )

  return (
    <div className="flex min-w-0 flex-col gap-2 text-xs">
      {roots.length > 0 && (
        <div
          aria-label="工作区授权根目录"
          role="group"
          className="flex max-h-20 min-w-0 flex-wrap gap-1 overflow-y-auto"
        >
          {roots.map((root) => (
            <Button
              key={root}
              type="button"
              size="xs"
              variant={current === root ? "secondary" : "outline"}
              title={root}
              className="max-w-full"
              disabled={authorizing}
              onClick={() => void browse(root)}
            >
              <span className="truncate font-mono">{root}</span>
            </Button>
          ))}
        </div>
      )}
      <div className="flex min-w-0 items-center gap-1">
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label="返回上级目录"
          disabled={authorizing || !page?.parentPath}
          onClick={() => page?.parentPath && void browse(page.parentPath)}
        >
          <ArrowLeftIcon />
        </Button>
        <Input
          aria-label="目录路径或关键词"
          placeholder="输入绝对路径或筛选子文件夹"
          value={address}
          spellCheck={false}
          autoComplete="off"
          className="min-w-0 flex-1 font-mono text-xs"
          disabled={gettingRoots || authorizing}
          onChange={(event) => setAddress(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault()
              event.stopPropagation()
              jump()
            }
          }}
        />
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={gettingRoots || authorizing || !destination}
          onClick={jump}
        >
          跳转
        </Button>
      </div>
      {authorizeOnSelect && page && !covered && (
        <p className="text-muted-foreground">
          未授权目录，选中后将自动加入授权工作区
        </p>
      )}
      {error && (
        <div role="alert" className="min-w-0 break-words text-destructive">
          <p>{error.title}</p>
          {error.detail && <p>{error.detail}</p>}
        </div>
      )}
      {loading ? (
        <div
          role="status"
          className="flex items-center justify-center gap-2 py-4 text-muted-foreground"
        >
          <Spinner />
          <span>读取目录中…</span>
        </div>
      ) : (
        page && (
          <>
            <DirectoryRows
              entries={dirs}
              filtering={!!keyword}
              busy={authorizing}
              onBrowse={browse}
              onSelect={select}
            />
            {page.truncated && (
              <p className="text-muted-foreground">
                仅显示前 500 个子目录，可输入完整路径直达
              </p>
            )}
            <div className="flex items-center justify-end gap-2">
              {canSelectCurrent && address !== current && (
                <span
                  data-i18n-ignore="true"
                  title={current}
                  className="truncate font-mono text-muted-foreground"
                >
                  {current}
                </span>
              )}
              <Button
                type="button"
                size="xs"
                className="self-end"
                title={current}
                disabled={authorizing || !canSelectCurrent}
                onClick={() => void select(current)}
              >
                {authorizing && <Spinner />}
                选中当前目录
              </Button>
            </div>
          </>
        )
      )}
    </div>
  )
}

// 输入直达路径时保持目录列表稳定，避免每次按键重建最多 500 行按钮。
const DirectoryRows = React.memo(function DirectoryRows({
  entries: dirs,
  filtering,
  busy,
  onBrowse,
  onSelect,
}: {
  filtering: boolean
  entries: DirectoryPage["entries"]
  busy: boolean
  onBrowse: (path: string) => void
  onSelect: (path: string) => void
}) {
  return (
    <div className="max-h-52 min-w-0 overflow-y-auto overscroll-contain">
      {dirs.length === 0 ? (
        <p role="status" className="py-4 text-center text-muted-foreground">
          {filtering ? "无匹配子文件夹" : "当前目录下无子文件夹"}
        </p>
      ) : (
        dirs.map((dir) => (
          <DirectoryRow
            key={dir.path}
            dir={dir}
            busy={busy}
            onBrowse={onBrowse}
            onSelect={onSelect}
          />
        ))
      )}
    </div>
  )
})

// 缩小匹配范围时复用已有行，避免重建仍可见的按钮。
const DirectoryRow = React.memo(function DirectoryRow({
  dir,
  busy,
  onBrowse,
  onSelect,
}: {
  dir: DirectoryPage["entries"][number]
  busy: boolean
  onBrowse: (path: string) => void
  onSelect: (path: string) => void
}) {
  return (
    <div className="flex min-w-0 items-center gap-1 rounded-md hover:bg-accent/70">
      <button
        type="button"
        title={dir.path}
        disabled={busy}
        onClick={() => onBrowse(dir.path)}
        className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left disabled:opacity-50"
      >
        <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" />
        <span data-i18n-ignore="true" className="truncate font-mono">
          {dir.name}
        </span>
      </button>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        title={dir.path}
        disabled={busy}
        onClick={() => onSelect(dir.path)}
      >
        选择
        <span data-i18n-ignore="true" className="sr-only">
          {" "}
          {dir.name}
        </span>
      </Button>
    </div>
  )
})
