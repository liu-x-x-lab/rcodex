import { gatewayApi, type BotGroupGitCommitState } from "./gateway-api.ts"
import type {
  WorkspaceGitBranch,
  WorkspaceGitCommit,
  WorkspaceGitDiffResponse,
  WorkspaceGitStatusResponse,
} from "./sessions-api.ts"

export type { BotGroupGitCommitState }

export const BOTGROUP_GIT_CAPSULE_MAX_FILES = 30

export interface NormalizedBotGroupGitChangeFile {
  path: string
  originalPath?: string
  status: string
  group?: "staged" | "unstaged" | "untracked"
  insertions?: number
  deletions?: number
  committed?: boolean
}

export interface NormalizedBotGroupGitChangeCommit {
  hash: string
  shortHash: string
  subject?: string
}

export interface NormalizedBotGroupGitChanges {
  branch?: string
  commits: NormalizedBotGroupGitChangeCommit[]
  commitHash?: string
  shortHash?: string
  totalFiles: number
  insertions?: number
  deletions?: number
  hasUncommitted?: boolean
  commitState?: BotGroupGitCommitState
  uncommittedCount?: number
  truncated: boolean
  overflowCount: number
  summary?: string
  files: NormalizedBotGroupGitChangeFile[]
}

export interface BotGroupGitInitialSelection {
  tab: "changes" | "history"
  filePath?: string
  commitHash?: string
}

export interface BotGroupGitClient {
  getBotGroupGitStatus: (
    groupId: string,
    opts?: { offset?: number; limit?: number; signal?: AbortSignal }
  ) => Promise<WorkspaceGitStatusResponse>
  getBotGroupGitBranches: (
    groupId: string,
    opts?: { query?: string; offset?: number; signal?: AbortSignal }
  ) => Promise<{
    entries: WorkspaceGitBranch[]
    hasMore?: boolean
    nextOffset?: number
    total?: number
  }>
  getBotGroupGitHistory: (
    groupId: string,
    opts?: { limit?: number; cursor?: string; signal?: AbortSignal }
  ) => Promise<{
    state: "repository" | "not-repository"
    entries: WorkspaceGitCommit[]
    hasMore?: boolean
    nextCursor?: string | null
  }>
  getBotGroupGitCommitFiles: (
    groupId: string,
    commit: string,
    opts?: { offset?: number; signal?: AbortSignal }
  ) => Promise<{
    entries: Array<{ path: string; originalPath?: string; status: string }>
    hasMore?: boolean
    nextOffset?: number
    total?: number
  }>
  getBotGroupGitDiff: (
    groupId: string,
    params: {
      path: string
      originalPath?: string
      commit?: string
      group?: "staged" | "unstaged" | "untracked"
      cursor?: number
      limit?: number
      snapshotId?: string
      signal?: AbortSignal
    }
  ) => Promise<WorkspaceGitDiffResponse>
  getBotGroupGitCommitDiff: (
    groupId: string,
    params: {
      commit: string
      path: string
      originalPath?: string
      cursor?: number
      limit?: number
      snapshotId?: string
      signal?: AbortSignal
    }
  ) => Promise<WorkspaceGitDiffResponse>
}

function unwrapNestedRecord<T extends object>(raw: unknown, nestedKey: string): T {
  if (raw && typeof raw === "object") {
    const rec = raw as Record<string, unknown>
    const nested = rec[nestedKey]
    if (nested && typeof nested === "object" && !Array.isArray(nested)) {
      return nested as T
    }
  }
  return raw as T
}

/**
 * 为指定协作群构造符合 `WorkspaceGitApi` 的只读 Git 适配器，
 * 自动对接 6 个 `/botgroups/:id/git/*` 只读接口并屏蔽写分支接口。
 */
export function createBotGroupGitApi(
  groupId: string,
  client: BotGroupGitClient = gatewayApi
) {
  return {
    gitStatus: async (_workspacePath: string, offset = 0, limit = 50, signal?: AbortSignal) => {
      const resp = await client.getBotGroupGitStatus(groupId, { offset, limit, signal })
      return unwrapNestedRecord<WorkspaceGitStatusResponse>(resp, "status")
    },
    gitBranches: async (_workspacePath: string, query = "", offset = 0, signal?: AbortSignal) => {
      const resp = await client.getBotGroupGitBranches(groupId, { query, offset, signal })
      return unwrapNestedRecord<{
        entries: WorkspaceGitBranch[]
        hasMore?: boolean
        nextOffset?: number
        total?: number
      }>(resp, "branches")
    },
    gitHistory: async (_workspacePath: string, limit = 20, cursor = "", signal?: AbortSignal) => {
      const resp = await client.getBotGroupGitHistory(groupId, { limit, cursor, signal })
      return unwrapNestedRecord<{
        state: "repository" | "not-repository"
        entries: WorkspaceGitCommit[]
        hasMore?: boolean
        nextCursor?: string | null
      }>(resp, "history")
    },
    gitCommitFiles: async (
      _workspacePath: string,
      commit: string,
      offset = 0,
      signal?: AbortSignal
    ) => {
      const resp = await client.getBotGroupGitCommitFiles(groupId, commit, { offset, signal })
      return unwrapNestedRecord<{
        entries: Array<{ path: string; originalPath?: string; status: string }>
        hasMore?: boolean
        nextOffset?: number
        total?: number
      }>(resp, "commitFiles")
    },
    gitDiff: async (params: {
      workspacePath: string
      path: string
      originalPath?: string
      commit?: string
      group?: "staged" | "unstaged" | "untracked"
      cursor?: number
      limit?: number
      snapshotId?: string
      signal?: AbortSignal
    }) => {
      if (params.commit) {
        const resp = await client.getBotGroupGitCommitDiff(groupId, {
          commit: params.commit,
          path: params.path,
          originalPath: params.originalPath,
          cursor: params.cursor,
          limit: params.limit,
          snapshotId: params.snapshotId,
          signal: params.signal,
        })
        return unwrapNestedRecord<WorkspaceGitDiffResponse>(resp, "diff")
      }
      const resp = await client.getBotGroupGitDiff(groupId, {
        path: params.path,
        originalPath: params.originalPath,
        group: params.group,
        cursor: params.cursor,
        limit: params.limit,
        snapshotId: params.snapshotId,
        signal: params.signal,
      })
      return unwrapNestedRecord<WorkspaceGitDiffResponse>(resp, "diff")
    },
  }
}

function readOptionalFiniteInt(val: unknown): number | undefined {
  return typeof val === "number" && Number.isFinite(val) && val >= 0
    ? Math.floor(val)
    : undefined
}

function readOptionalTrimmedString(val: unknown): string | undefined {
  if (typeof val !== "string") return undefined
  const trimmed = val.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

/**
 * 归一化群消息 `meta.gitChanges` 契约，兼容字符串数组或结构化文件项，
 * 并限制内联展示条数避免长列表影响聊天滚动性能。
 */
export function normalizeBotGroupGitChanges(raw: unknown): NormalizedBotGroupGitChanges | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const rec = raw as Record<string, unknown>

  const branch = readOptionalTrimmedString(rec.branch)
  const commits: NormalizedBotGroupGitChangeCommit[] = []
  if (Array.isArray(rec.commits)) {
    for (const c of rec.commits) {
      if (!c || typeof c !== "object") continue
      const cRec = c as Record<string, unknown>
      const hash = readOptionalTrimmedString(cRec.hash)
      if (!hash) continue
      commits.push({
        hash,
        shortHash: readOptionalTrimmedString(cRec.shortHash) ?? hash.slice(0, 7),
        subject: readOptionalTrimmedString(cRec.subject),
      })
    }
  }
  const commitHash =
    commits[0]?.hash ??
    readOptionalTrimmedString(rec.commitHash) ??
    readOptionalTrimmedString(rec.commit) ??
    readOptionalTrimmedString(rec.headCommit)
  const shortHash =
    commits[0]?.shortHash ??
    readOptionalTrimmedString(rec.shortHash) ??
    (commitHash ? commitHash.slice(0, 7) : undefined)
  const summary = readOptionalTrimmedString(rec.summary)

  const rawFiles = Array.isArray(rec.files)
    ? rec.files
    : Array.isArray(rec.entries)
      ? rec.entries
      : Array.isArray(rec.changedFiles)
        ? rec.changedFiles
        : []

  const parsedFiles: NormalizedBotGroupGitChangeFile[] = []
  const seenPaths = new Set<string>()
  for (const item of rawFiles) {
    if (typeof item === "string") {
      const cleanPath = item.trim()
      if (!cleanPath || seenPaths.has(cleanPath)) continue
      seenPaths.add(cleanPath)
      parsedFiles.push({ path: cleanPath, status: "M" })
      continue
    }
    if (!item || typeof item !== "object") continue
    const fileRec = item as Record<string, unknown>
    const cleanPath = readOptionalTrimmedString(fileRec.path)
    if (!cleanPath || seenPaths.has(cleanPath)) continue
    seenPaths.add(cleanPath)
    const rawGroup = readOptionalTrimmedString(fileRec.group)
    const group =
      rawGroup === "staged" || rawGroup === "unstaged" || rawGroup === "untracked"
        ? rawGroup
        : undefined
    const statusRaw = readOptionalTrimmedString(fileRec.status)?.toUpperCase() || "M"
    const originalPath = readOptionalTrimmedString(fileRec.originalPath)
    const insertions =
      readOptionalFiniteInt(fileRec.insertions) ?? readOptionalFiniteInt(fileRec.additions)
    const deletions = readOptionalFiniteInt(fileRec.deletions)
    const committed =
      typeof fileRec.committed === "boolean" ? fileRec.committed : undefined
    parsedFiles.push({
      path: cleanPath,
      ...(originalPath ? { originalPath } : {}),
      status: statusRaw,
      ...(group ? { group } : {}),
      ...(insertions !== undefined ? { insertions } : {}),
      ...(deletions !== undefined ? { deletions } : {}),
      ...(committed !== undefined ? { committed } : {}),
    })
  }

  const totalFilesRaw =
    readOptionalFiniteInt(rec.totalFiles) ??
    readOptionalFiniteInt(rec.changedFilesCount) ??
    readOptionalFiniteInt(rec.count)
  const totalFiles = Math.max(parsedFiles.length, totalFilesRaw ?? 0)

  if (totalFiles === 0 && !commitHash && commits.length === 0) {
    return null
  }

  const cappedFiles = parsedFiles.slice(0, BOTGROUP_GIT_CAPSULE_MAX_FILES)
  const overflowCount = Math.max(0, totalFiles - cappedFiles.length)
  const explicitCommitState: BotGroupGitCommitState | undefined =
    rec.commitState === "committed" ||
    rec.commitState === "uncommitted" ||
    rec.commitState === "partial"
      ? rec.commitState
      : undefined
  const explicitUncommittedCount = readOptionalFiniteInt(rec.uncommittedCount)
  const hasCommittedFile = parsedFiles.some((f) => f.committed === true)
  const parsedUncommittedCount = parsedFiles.filter((f) => f.committed === false).length
  const hasExplicitFileCommitFlag = parsedFiles.some((f) => typeof f.committed === "boolean")

  const uncommittedCount =
    explicitUncommittedCount !== undefined
      ? explicitUncommittedCount
      : hasExplicitFileCommitFlag
        ? parsedUncommittedCount
        : explicitCommitState === "committed"
          ? 0
          : undefined

  const hasUncommitted =
    typeof rec.hasUncommitted === "boolean"
      ? rec.hasUncommitted
      : typeof rec.dirty === "boolean"
        ? rec.dirty
        : explicitCommitState === "uncommitted" || explicitCommitState === "partial"
          ? true
          : explicitCommitState === "committed"
            ? false
            : parsedUncommittedCount > 0
              ? true
              : hasCommittedFile
                ? false
                : undefined

  // 优先透传后端 commitState；旧数据缺失时按提交与未提交文件状态回退推导
  const hasCommittedWork = commits.length > 0 || Boolean(commitHash) || hasCommittedFile
  const commitState: BotGroupGitCommitState | undefined =
    explicitCommitState ??
    (hasUncommitted === true
      ? hasCommittedWork
        ? "partial"
        : "uncommitted"
      : hasUncommitted === false || commits.length > 0 || Boolean(commitHash)
        ? "committed"
        : undefined)

  return {
    branch,
    commits,
    commitHash,
    shortHash,
    totalFiles,
    insertions: readOptionalFiniteInt(rec.insertions) ?? readOptionalFiniteInt(rec.additions),
    deletions: readOptionalFiniteInt(rec.deletions),
    hasUncommitted,
    commitState,
    uncommittedCount,
    truncated: Boolean(rec.truncated) || overflowCount > 0,
    overflowCount,
    summary,
    files: cappedFiles,
  }
}

/** 根据本轮修改胶囊上下文生成 `WorkspaceGitSheet` 预选定位参数。 */
export function buildBotGroupGitInitialSelection(
  changes: NormalizedBotGroupGitChanges,
  filePath?: string
): BotGroupGitInitialSelection {
  const cleanTarget = filePath?.trim()
  const matchedEntry = cleanTarget
    ? changes.files.find((f) => f.path === cleanTarget || f.originalPath === cleanTarget)
    : changes.files[0]
  const resolvedPath = cleanTarget || matchedEntry?.path

  if (matchedEntry?.committed === true && changes.commitHash) {
    return {
      tab: "history",
      commitHash: changes.commitHash,
      ...(resolvedPath ? { filePath: resolvedPath } : {}),
    }
  }
  if (matchedEntry?.committed === false) {
    return {
      tab: "changes",
      ...(resolvedPath ? { filePath: resolvedPath } : {}),
    }
  }

  const preferHistory = Boolean(changes.commitHash) && changes.hasUncommitted !== true
  if (preferHistory) {
    return {
      tab: "history",
      commitHash: changes.commitHash,
      ...(resolvedPath ? { filePath: resolvedPath } : {}),
    }
  }
  return {
    tab: "changes",
    ...(resolvedPath ? { filePath: resolvedPath } : {}),
  }
}

export function formatBotGroupGitCommitStateBadge(
  changes: Pick<NormalizedBotGroupGitChanges, "commitState" | "uncommittedCount">
): { state: "uncommitted" | "partial"; label: string } | null {
  if (changes.commitState === "uncommitted") {
    return { state: "uncommitted", label: "未提交" }
  }
  if (changes.commitState === "partial") {
    const count =
      typeof changes.uncommittedCount === "number" && changes.uncommittedCount > 0
        ? changes.uncommittedCount
        : undefined
    return {
      state: "partial",
      label: count ? `含 ${count} 个未提交` : "未提交",
    }
  }
  return null
}

export function formatBotGroupGitStatusBadge(status?: string): {
  label: string
  className: string
} {
  const code = (status || "M").trim().toUpperCase()
  switch (code) {
    case "A":
    case "?":
    case "U":
      return {
        label: code === "?" ? "?" : "A",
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
    default:
      return {
        label: "M",
        className: "bg-primary/12 text-primary",
      }
  }
}
