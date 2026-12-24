export interface LazyTreeEntry {
  path: string
  name: string
  displayName?: string
  type: "file" | "directory"
}

export const MAX_FLATTENED_TREE_NODES = 5000
export const MAX_CACHED_DIR_PATHS = 200
export const MAX_REFRESH_EXPANDED_DIRS = 24
export const MAX_VISUAL_TREE_DEPTH = 8

export type FlatLazyTreeRow<T extends LazyTreeEntry = LazyTreeEntry> =
  | {
      kind: "entry"
      key: string
      depth: number
      parentPath: string
      entry: T
      isExpanded: boolean
      isLoading: boolean
    }
  | {
      kind: "loading"
      key: string
      depth: number
      parentPath: string
    }
  | {
      kind: "error"
      key: string
      depth: number
      parentPath: string
      message: string
    }
  | {
      kind: "empty"
      key: string
      depth: number
      parentPath: string
    }
  | {
      kind: "truncated"
      key: string
      depth: number
      parentPath: string
    }

/** 计算指定文件相对路径的所有父级目录路径（由浅到深）。 */
export function buildAncestorPaths(filePath: string): string[] {
  const normalized = filePath.replace(/^\/+|\/+$/g, "")
  if (!normalized || !normalized.includes("/")) return []
  const parts = normalized.split("/").filter(Boolean)
  const ancestors: string[] = []
  for (let i = 0; i < parts.length - 1; i += 1) {
    ancestors.push(parts.slice(0, i + 1).join("/"))
  }
  return ancestors
}

/**
 * 将按路径缓存的目录树拍平为线性渲染行：
 * - 带入环与总行数上限保护（MAX_FLATTENED_TREE_NODES），避免异常符号链接或超大目录树拖垮渲染。
 */
export function flattenLazyFileTree<T extends LazyTreeEntry>(opts: {
  childrenByPath: Record<string, T[]>
  expandedPaths: ReadonlySet<string>
  loadingPaths: ReadonlySet<string>
  errorsByPath: Record<string, string>
  truncatedByPath: Record<string, boolean>
  maxNodes?: number
}): FlatLazyTreeRow<T>[] {
  const {
    childrenByPath,
    expandedPaths,
    loadingPaths,
    errorsByPath,
    truncatedByPath,
    maxNodes = MAX_FLATTENED_TREE_NODES,
  } = opts

  const rows: FlatLazyTreeRow<T>[] = []
  const visiting = new Set<string>()

  function appendChildren(parentPath: string, depth: number) {
    if (rows.length >= maxNodes) return
    if (visiting.has(parentPath)) return
    visiting.add(parentPath)

    const entries = childrenByPath[parentPath]
    const isLoading = loadingPaths.has(parentPath)
    const errMsg = errorsByPath[parentPath]

    if (!entries) {
      if (errMsg) {
        rows.push({
          kind: "error",
          key: `error:${parentPath}`,
          depth,
          parentPath,
          message: errMsg,
        })
      } else if (isLoading) {
        rows.push({
          kind: "loading",
          key: `loading:${parentPath}`,
          depth,
          parentPath,
        })
      }
      visiting.delete(parentPath)
      return
    }

    if (entries.length === 0 && parentPath !== "") {
      rows.push({
        kind: "empty",
        key: `empty:${parentPath}`,
        depth,
        parentPath,
      })
      visiting.delete(parentPath)
      return
    }

    for (const entry of entries) {
      if (rows.length >= maxNodes) break
      const isDir = entry.type === "directory"
      const isExpanded = isDir && expandedPaths.has(entry.path)
      const childLoading = isDir && loadingPaths.has(entry.path)

      rows.push({
        kind: "entry",
        key: `entry:${entry.path}`,
        depth,
        parentPath,
        entry,
        isExpanded,
        isLoading: childLoading,
      })

      if (isExpanded) {
        appendChildren(entry.path, depth + 1)
      }
    }

    if (parentPath !== "" && truncatedByPath[parentPath] && rows.length < maxNodes) {
      rows.push({
        kind: "truncated",
        key: `truncated:${parentPath}`,
        depth,
        parentPath,
      })
    }

    visiting.delete(parentPath)
  }

  appendChildren("", 0)
  return rows
}
