// 只清理展示副本，保留原始条目供治理操作使用。
export function memoryExcerpt(raw?: string) {
  return (raw ?? "")
    .replace(/^[ \t]*#{1,6}[ \t]*(?:Summary\b[:：]?)?/gim, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/^[ \t]*摘要[:：]/gm, "")
    .replace(/\s+/g, " ")
    .trim()
}

export function memoryPage<T>(items: T[], all: boolean) {
  return {
    visible: all ? items : items.slice(0, 5),
    more: Math.max(0, items.length - 5),
  }
}
