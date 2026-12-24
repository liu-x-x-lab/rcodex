import { isAbsoluteWorkspacePath } from "./workspace-root-coverage.ts"

// 只匹配当前目录的直接子项，其他绝对路径保留原样交给宿主跳转。
export function directoryQuery(current: string, address: string) {
  if (!isAbsoluteWorkspacePath(address)) {
    return {
      keyword: address.trim().toLowerCase(),
      absolute: false,
      canSelectCurrent: true,
    }
  }
  const windows = /^(?:[a-z]:[\\/]|[\\/]{2})/i.test(current)
  const normalize = (path: string) =>
    (windows ? path.replaceAll("\\", "/").toLowerCase() : path).replace(
      /\/+$/,
      ""
    )
  const base = normalize(current)
  const input = normalize(address)
  const suffix = input.startsWith(base + "/")
    ? input.slice(base.length + 1)
    : ""
  const keyword =
    suffix.includes("/") || suffix === ".." || suffix === "."
      ? ""
      : suffix.toLowerCase()
  return {
    keyword,
    absolute: true,
    canSelectCurrent: input === base || !!keyword,
  }
}

// 两组均保留宿主排序，无需在每次按键时重新排序。
export function filterDirectories<T extends { name: string; type: string }>(
  entries: T[],
  keyword: string
) {
  const prefix: T[] = []
  const rest: T[] = []
  for (const entry of entries) {
    if (entry.type !== "directory") continue
    const index = keyword ? entry.name.toLowerCase().indexOf(keyword) : 0
    if (index === 0) prefix.push(entry)
    else if (index > 0) rest.push(entry)
  }
  return prefix.concat(rest)
}
