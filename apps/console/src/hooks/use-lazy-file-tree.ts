import * as React from "react"
import { isAbortError } from "@/lib/gateway-api"
import {
  buildAncestorPaths,
  flattenLazyFileTree,
  MAX_CACHED_DIR_PATHS,
  MAX_REFRESH_EXPANDED_DIRS,
  type FlatLazyTreeRow,
  type LazyTreeEntry,
} from "@/lib/lazy-file-tree"

export interface LazyFileTreeFetchResult<T extends LazyTreeEntry> {
  entries: T[]
  truncated: boolean
}

export interface UseLazyFileTreeOptions<T extends LazyTreeEntry> {
  /** 切换工作区/实体/Scope 时变化，自动中止在途请求并清空树缓存。 */
  scopeKey: string
  loadDir: (relPath: string, signal: AbortSignal) => Promise<LazyFileTreeFetchResult<T>>
  onError?: (relPath: string, error: unknown) => void
}

export interface UseLazyFileTreeResult<T extends LazyTreeEntry> {
  rows: FlatLazyTreeRow<T>[]
  rootEntries: T[]
  rootLoading: boolean
  rootError: string
  rootTruncated: boolean
  expandedPaths: ReadonlySet<string>
  hasExpandedDirs: boolean
  isRefreshing: boolean
  openRoot: (initialFilePath?: string) => Promise<void>
  toggleDir: (dirPath: string) => void
  retryDir: (dirPath: string) => void
  reloadDir: (dirPath: string) => Promise<void>
  directoryReady: (dirPath: string) => boolean
  directoryFailed: (dirPath: string) => boolean
  collapseAll: () => void
  refresh: () => void
  cancelAll: () => void
}

function evictExcessCache<T extends LazyTreeEntry>(
  cache: Record<string, T[]>,
  expandedPaths: ReadonlySet<string>
): Record<string, T[]> {
  const keys = Object.keys(cache)
  if (keys.length <= MAX_CACHED_DIR_PATHS) return cache
  const next = { ...cache }
  let count = keys.length
  // 优先淘汰未展开的非根目录缓存，保持树视图状态稳定
  for (const k of keys) {
    if (count <= MAX_CACHED_DIR_PATHS) break
    if (k !== "" && !expandedPaths.has(k)) {
      delete next[k]
      count -= 1
    }
  }
  if (count > MAX_CACHED_DIR_PATHS) {
    for (const k of keys) {
      if (count <= MAX_CACHED_DIR_PATHS) break
      if (k !== "" && k in next) {
        delete next[k]
        count -= 1
      }
    }
  }
  return next
}

/**
 * 原地懒加载文件树 Hook：
 * - 首次只拉根目录；点击文件夹原地展开并按路径缓存，二次展开免重复请求；
 * - 支持初始化文件时自动展开并预加载其祖先路径；
 * - 内置请求代次隔离与单路径 AbortController，防止切换范围或快点竞态污染。
 */
export function useLazyFileTree<T extends LazyTreeEntry>({
  scopeKey,
  loadDir,
  onError,
}: UseLazyFileTreeOptions<T>): UseLazyFileTreeResult<T> {
  const [childrenByPath, setChildrenByPath] = React.useState<Record<string, T[]>>({})
  const [expandedPaths, setExpandedPaths] = React.useState<Set<string>>(() => new Set())
  const [loadingPaths, setLoadingPaths] = React.useState<Set<string>>(() => new Set())
  const [errorsByPath, setErrorsByPath] = React.useState<Record<string, string>>({})
  const [truncatedByPath, setTruncatedByPath] = React.useState<Record<string, boolean>>({})

  const loadDirRef = React.useRef(loadDir)
  const onErrorRef = React.useRef(onError)
  React.useEffect(() => {
    loadDirRef.current = loadDir
  }, [loadDir])
  React.useEffect(() => {
    onErrorRef.current = onError
  }, [onError])

  const generationRef = React.useRef(0)
  const controllersRef = React.useRef<Map<string, AbortController>>(new Map())
  const childrenRef = React.useRef(childrenByPath)
  const expandedRef = React.useRef(expandedPaths)
  const errorsRef = React.useRef(errorsByPath)
  React.useLayoutEffect(() => {
    childrenRef.current = childrenByPath
    expandedRef.current = expandedPaths
    errorsRef.current = errorsByPath
  }, [childrenByPath, expandedPaths, errorsByPath])

  const cancelAll = React.useCallback(() => {
    generationRef.current += 1
    for (const ctrl of controllersRef.current.values()) {
      ctrl.abort()
    }
    controllersRef.current.clear()
    setLoadingPaths(new Set())
  }, [])

  React.useEffect(() => {
    cancelAll()
    // 同一轮 effect 内随即调用 openRoot，不能再命中上个区域的根目录。
    childrenRef.current = {}
    expandedRef.current = new Set()
    errorsRef.current = {}
    setChildrenByPath({})
    setExpandedPaths(new Set())
    setErrorsByPath({})
    setTruncatedByPath({})
  }, [scopeKey, cancelAll])

  React.useEffect(() => {
    const controllers = controllersRef.current
    return () => {
      for (const ctrl of controllers.values()) {
        ctrl.abort()
      }
      controllers.clear()
    }
  }, [])

  const fetchDir = React.useCallback(async (relPath: string) => {
    const prevCtrl = controllersRef.current.get(relPath)
    if (prevCtrl) prevCtrl.abort()

    const ctrl = new AbortController()
    controllersRef.current.set(relPath, ctrl)
    const gen = generationRef.current

    setLoadingPaths((prev) => {
      const next = new Set(prev)
      next.add(relPath)
      return next
    })
    setErrorsByPath((prev) => {
      if (!(relPath in prev)) return prev
      const next = { ...prev }
      delete next[relPath]
      return next
    })

    try {
      const resp = await loadDirRef.current(relPath, ctrl.signal)
      if (ctrl.signal.aborted || generationRef.current !== gen) return
      setChildrenByPath((prev) =>
        evictExcessCache({ ...prev, [relPath]: resp.entries }, expandedRef.current)
      )
      setTruncatedByPath((prev) => ({ ...prev, [relPath]: resp.truncated }))
    } catch (err) {
      if (isAbortError(err) || ctrl.signal.aborted || generationRef.current !== gen) return
      const msg = err instanceof Error ? err.message : "读取目录失败"
      setErrorsByPath((prev) => ({ ...prev, [relPath]: msg }))
      onErrorRef.current?.(relPath, err)
    } finally {
      if (controllersRef.current.get(relPath) === ctrl) {
        controllersRef.current.delete(relPath)
      }
      if (generationRef.current === gen && !controllersRef.current.has(relPath)) {
        setLoadingPaths((prev) => {
          if (!prev.has(relPath)) return prev
          const next = new Set(prev)
          next.delete(relPath)
          return next
        })
      }
    }
  }, [])

  const openRoot = React.useCallback(
    async (initialFilePath?: string) => {
      const tasks: Promise<void>[] = []
      if (!childrenRef.current[""]) {
        tasks.push(fetchDir(""))
      }
      if (initialFilePath) {
        const ancestors = buildAncestorPaths(initialFilePath)
        if (ancestors.length > 0) {
          setExpandedPaths((prev) => {
            const next = new Set(prev)
            for (const dir of ancestors) next.add(dir)
            return next
          })
          for (const dir of ancestors) {
            if (!childrenRef.current[dir]) {
              tasks.push(fetchDir(dir))
            }
          }
        }
      }
      await Promise.allSettled(tasks)
    },
    [fetchDir]
  )

  const toggleDir = React.useCallback(
    (dirPath: string) => {
      if (!dirPath) return
      if (expandedRef.current.has(dirPath)) {
        setExpandedPaths((prev) => {
          if (!prev.has(dirPath)) return prev
          const next = new Set(prev)
          next.delete(dirPath)
          return next
        })
        return
      }
      setExpandedPaths((prev) => {
        const next = new Set(prev)
        next.add(dirPath)
        return next
      })
      if (!childrenRef.current[dirPath] || errorsRef.current[dirPath]) {
        void fetchDir(dirPath)
      }
    },
    [fetchDir]
  )

  const retryDir = React.useCallback(
    (dirPath: string) => {
      void fetchDir(dirPath)
    },
    [fetchDir]
  )

  const collapseAll = React.useCallback(() => {
    setExpandedPaths(new Set())
  }, [])

  const refresh = React.useCallback(() => {
    // 保留有限数量的浅层已展开目录并在清空缓存后重新拉取，兼顾刷新直观性与并发边界
    const preserved = Array.from(expandedRef.current)
      .sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b))
      .slice(0, MAX_REFRESH_EXPANDED_DIRS)

    cancelAll()
    setChildrenByPath({})
    setErrorsByPath({})
    setTruncatedByPath({})
    setExpandedPaths(new Set(preserved))

    void fetchDir("")
    for (const dir of preserved) {
      void fetchDir(dir)
    }
  }, [cancelAll, fetchDir])

  const rows = React.useMemo(
    () =>
      flattenLazyFileTree({
        childrenByPath,
        expandedPaths,
        loadingPaths,
        errorsByPath,
        truncatedByPath,
      }),
    [childrenByPath, expandedPaths, loadingPaths, errorsByPath, truncatedByPath]
  )

  const rootEntries = childrenByPath[""] ?? []
  const rootLoading = loadingPaths.has("")
  const rootError = errorsByPath[""] ?? ""
  const rootTruncated = Boolean(truncatedByPath[""])

  return {
    rows,
    rootEntries,
    rootLoading,
    rootError,
    rootTruncated,
    expandedPaths,
    hasExpandedDirs: expandedPaths.size > 0,
    isRefreshing: loadingPaths.size > 0,
    openRoot,
    toggleDir,
    retryDir,
    reloadDir: fetchDir,
    directoryReady: path => Array.isArray(childrenByPath[path]) && !loadingPaths.has(path) && !errorsByPath[path],
    directoryFailed: path => Boolean(errorsByPath[path]),
    collapseAll,
    refresh,
    cancelAll,
  }
}
