// 宿主系统可能与浏览器所在系统不同，按路径本身识别盘符、UNC 和 POSIX。
const windowsDrive = /^[a-z]:[\\/]/i
const uncShare = /^(?:\\\\|\/\/)([^\\/]+)[\\/]([^\\/]+)(?:[\\/]|$)/

export function isAbsoluteWorkspacePath(path: string): boolean {
  return (
    !path.includes("\0") &&
    (path.startsWith("/") || windowsDrive.test(path) || uncShare.test(path))
  )
}

function comparablePath(
  path: string
): { volume: string; parts: string[] } | null {
  if (!isAbsoluteWorkspacePath(path)) return null
  let volume = "/"
  let rest = path
  const share = uncShare.exec(path)
  if (share || windowsDrive.test(path)) {
    const length = share ? share[0].length : 3
    volume = (
      share ? `//${share[1]}/${share[2]}` : path.slice(0, 2)
    ).toLowerCase()
    rest = path.slice(length).replaceAll("\\", "/").toLowerCase()
  }
  const parts = rest.split("/").filter((part) => part && part !== ".")
  // 含 .. 的原始路径可能穿过符号链接，仅用 Gateway 返回的规范路径判定。
  return parts.includes("..") ? null : { volume, parts }
}

export function isPathCoveredByRoots(
  path: string,
  roots: readonly string[]
): boolean {
  const target = comparablePath(path)
  if (!target) return false
  return roots.some((root) => {
    const base = comparablePath(root)
    return (
      base !== null &&
      base.volume === target.volume &&
      base.parts.every((part, index) => part === target.parts[index])
    )
  })
}

type DirectorySelection = {
  target: string
  currentPath: string
  isWithinAllowedRoots?: boolean
  roots: string[]
}

type AddRoot = (path: string) => Promise<{ path: string; roots?: string[] }>

export async function authorizeWorkspaceSelection(
  { target, currentPath, isWithinAllowedRoots, roots }: DirectorySelection,
  addRoot: AddRoot
) {
  // 当前页的服务端判定优先于打开时的根快照。即使父目录在根外，
  // 其子目录仍可命中一个更具体的授权根，例如 /projects 下已授权的 /projects/app。
  let covered: boolean
  if (target === currentPath) {
    covered = isWithinAllowedRoots ?? isPathCoveredByRoots(target, roots)
  } else if (
    isWithinAllowedRoots === true &&
    isPathCoveredByRoots(target, [currentPath])
  ) {
    covered = true
  } else {
    const candidates =
      isWithinAllowedRoots === false
        ? roots.filter((root) => !isPathCoveredByRoots(currentPath, [root]))
        : roots
    covered = isPathCoveredByRoots(target, candidates)
  }
  if (covered) return { path: target, roots, added: false }

  const result = await addRoot(target)
  const path = result.path || target
  return {
    path,
    roots: result.roots ?? [...new Set([...roots, path])],
    added: true,
  }
}
