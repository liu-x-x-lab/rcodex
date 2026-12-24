export type MemoryTab = "inbox" | "stale_conflicts" | "entries" | "dream" | "trash" | "pinned"
export type EngineMode = "openviking_native" | "local_managed"

// 状态返回前只允许通用列表，旧网关缺少模式字段时由调用方按本地模式处理。
export function resolveMemoryTab(tab: string, mode?: EngineMode): MemoryTab {
  if (mode === "openviking_native" && tab === "pinned") return tab
  if (
    mode === "local_managed" &&
    (tab === "inbox" || tab === "stale_conflicts" || tab === "dream" || tab === "trash")
  )
    return tab
  return "entries"
}

export function parseRuleMarkdown(name: string, raw: string) {
  const body = raw.replace(/^\uFEFF/, "").trim()
  const heading = /^#[ \t]+([^\r\n]+)\r?\n/.exec(body)
  return {
    title: heading?.[1].trim() || name.replace(/\.md$/i, ""),
    content: body.slice(heading?.[0].length ?? 0).trim(),
  }
}
