export interface RawImportableThreadItem {
  threadId?: string
  id?: string
  provider?: string
  title?: string
  preview?: string
  workspacePath?: string
  updatedAt?: string
  createdAt?: string
  alreadyImported?: boolean
  hasReplayableHistory?: boolean
}

export interface NormalizedImportableThreadItem {
  threadId: string
  provider: string
  title?: string
  preview?: string
  workspacePath?: string
  updatedAt?: string
  createdAt?: string
  alreadyImported?: boolean
}

export interface NormalizedImportableThreadGroup {
  key: string
  provider: string
  label: string
  items: NormalizedImportableThreadItem[]
}

export interface RawImportableThreadsResponse {
  groups?: Array<{
    provider?: string
    label?: string
    workspacePath?: string
    threads?: RawImportableThreadItem[]
    items?: RawImportableThreadItem[]
  }>
  threads?: RawImportableThreadItem[]
}

function workspaceGroupLabel(workspacePath: string): string {
  const cleaned = workspacePath.trim().replace(/[\\/]+$/, "")
  if (!cleaned) return "默认工作区"
  const parts = cleaned.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] || cleaned
}

function normalizeItem(
  raw: RawImportableThreadItem,
  fallbackProvider?: string,
  fallbackWorkspace?: string
): NormalizedImportableThreadItem | null {
  const threadId = String(raw?.threadId ?? raw?.id ?? "").trim()
  if (!threadId) return null
  const provider = String(raw?.provider ?? fallbackProvider ?? "codex").trim() || "codex"
  const workspacePath = String(raw?.workspacePath ?? fallbackWorkspace ?? "").trim() || undefined
  return {
    threadId,
    provider,
    title: typeof raw?.title === "string" ? raw.title : undefined,
    preview: typeof raw?.preview === "string" ? raw.preview : undefined,
    workspacePath,
    updatedAt: typeof raw?.updatedAt === "string" ? raw.updatedAt : undefined,
    createdAt: typeof raw?.createdAt === "string" ? raw.createdAt : undefined,
    alreadyImported: Boolean(raw?.alreadyImported),
  }
}

/**
 * 统一兼容 Gateway 返回的 `{ groups: [{ workspacePath, threads: [{ id }] }] }`
 * 与旧版/测试桩的 `{ groups: [{ provider, label, items: [{ threadId }] }] }` 或扁平 `{ threads }` 结构。
 */
export function normalizeImportableThreadGroups(
  resp: RawImportableThreadsResponse | null | undefined
): NormalizedImportableThreadGroup[] {
  if (!resp) return []
  if (Array.isArray(resp.groups) && resp.groups.length > 0) {
    const normalized: NormalizedImportableThreadGroup[] = []
    resp.groups.forEach((group, index) => {
      const rawItems = Array.isArray(group.threads)
        ? group.threads
        : Array.isArray(group.items)
          ? group.items
          : []
      const items = rawItems
        .map((item) => normalizeItem(item, group.provider, group.workspacePath))
        .filter((item): item is NormalizedImportableThreadItem => item !== null)
      if (items.length === 0) return
      const provider = String(group.provider ?? items[0]?.provider ?? "codex").trim() || "codex"
      const ws = String(group.workspacePath ?? "").trim()
      const label =
        String(group.label ?? "").trim() ||
        (ws ? workspaceGroupLabel(ws) : provider)
      const key = ws ? `ws:${ws}:${index}` : `prov:${provider}:${index}`
      normalized.push({ key, provider, label, items })
    })
    return normalized
  }

  if (Array.isArray(resp.threads) && resp.threads.length > 0) {
    const byProvider = new Map<string, NormalizedImportableThreadItem[]>()
    for (const raw of resp.threads) {
      const item = normalizeItem(raw)
      if (!item) continue
      const bucket = byProvider.get(item.provider) ?? []
      bucket.push(item)
      byProvider.set(item.provider, bucket)
    }
    return Array.from(byProvider.entries()).map(([provider, items]) => ({
      key: `prov:${provider}`,
      provider,
      label: provider,
      items,
    }))
  }

  return []
}
