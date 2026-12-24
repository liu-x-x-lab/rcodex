export type DiffViewMode = "split" | "unified"

export const DIFF_VIEW_MODE_STORAGE_KEY = "rcodex.console.diffViewMode"

export function readStoredDiffViewMode(): DiffViewMode {
  try {
    if (typeof window === "undefined" || !window.localStorage) return "split"
    const raw = window.localStorage.getItem(DIFF_VIEW_MODE_STORAGE_KEY)
    return raw === "unified" || raw === "split" ? raw : "split"
  } catch {
    return "split"
  }
}

export function writeStoredDiffViewMode(mode: DiffViewMode): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return
    window.localStorage.setItem(DIFF_VIEW_MODE_STORAGE_KEY, mode)
  } catch {
    // 忽略隐私模式或禁用存储异常
  }
}

export type UnifiedDiffLineKind =
  | "meta"
  | "hunk"
  | "context"
  | "add"
  | "delete"
  | "no_newline"

export interface ParsedUnifiedDiffLine {
  kind: UnifiedDiffLineKind
  raw: string
  /** 去除前导 + / - / 空格 后的正文内容（meta/hunk 保留原文） */
  text: string
  oldLine: number | null
  newLine: number | null
}

export type SplitDiffCell =
  | {
      kind: "context" | "delete" | "add"
      lineNumber: number | null
      text: string
    }
  | {
      kind: "empty"
      lineNumber: null
      text: string
    }

export type SplitDiffRow =
  | {
      kind: "meta" | "hunk" | "no_newline"
      key: string
      raw: string
    }
  | {
      kind: "pair"
      key: string
      left: SplitDiffCell
      right: SplitDiffCell
    }

const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/
const FILE_HEADER_START_RE =
  /^(?:diff --git |index |new file mode |deleted file mode |old mode |new mode |similarity index |dissimilarity index |rename from |rename to |copy from |copy to |--- (?:\/dev\/null|a\/|")|\+\+\+ (?:\/dev\/null|b\/|"))/

/**
 * 解析 unified diff 分页文本并还原旧/新文件行号：
 * - 支持传入分页续接起点 oldLineStart / newLineStart（cursor > 0 落在 hunk 中间时保持行号连续）；
 * - 通过 inHeader 状态区分文件头 `---`/`+++` 与 hunk 内部以 `--`/`++` 开头的代码行。
 */
export function parseDiffLines(
  diff: string,
  options?: {
    cursor?: number
    oldLineStart?: number
    newLineStart?: number
    maxLines?: number
  }
): ParsedUnifiedDiffLine[] {
  if (!diff) return []
  const rawLines = diff.split("\n")
  const lines =
    typeof options?.maxLines === "number" && options.maxLines > 0
      ? rawLines.slice(0, options.maxLines)
      : rawLines

  const cursor = options?.cursor ?? 0
  const hasResumeOld =
    typeof options?.oldLineStart === "number" &&
    Number.isFinite(options.oldLineStart) &&
    options.oldLineStart > 0
  const hasResumeNew =
    typeof options?.newLineStart === "number" &&
    Number.isFinite(options.newLineStart) &&
    options.newLineStart > 0

  let oldLine: number | null = hasResumeOld ? Math.floor(options!.oldLineStart!) : null
  let newLine: number | null =
    hasResumeNew && (hasResumeOld || cursor === 0)
      ? Math.floor(options!.newLineStart!)
      : null

  // cursor === 0 默认从文件头开始；cursor > 0 且存在合法起算行号则从 hunk 内部续接
  let inHeader = cursor === 0 || (!hasResumeOld && !hasResumeNew)

  const parsed: ParsedUnifiedDiffLine[] = []

  for (const raw of lines) {
    if (raw.startsWith("diff --git ")) {
      inHeader = true
      oldLine = null
      newLine = null
      parsed.push({ kind: "meta", raw, text: raw, oldLine: null, newLine: null })
      continue
    }

    const hunkMatch = raw.match(HUNK_HEADER_RE)
    if (hunkMatch) {
      inHeader = false
      oldLine = Number(hunkMatch[1])
      newLine = Number(hunkMatch[2])
      parsed.push({ kind: "hunk", raw, text: raw, oldLine: null, newLine: null })
      continue
    }

    if (inHeader) {
      if (
        FILE_HEADER_START_RE.test(raw) ||
        raw.startsWith("--- ") ||
        raw.startsWith("+++ ")
      ) {
        parsed.push({ kind: "meta", raw, text: raw, oldLine: null, newLine: null })
        continue
      }
      // cursor > 0 未提供起始行号但首行已是代码行时，切入 hunk 解析模式
      if (cursor > 0 && (raw.startsWith("+") || raw.startsWith("-") || raw.startsWith(" "))) {
        inHeader = false
      } else {
        parsed.push({ kind: "meta", raw, text: raw, oldLine: null, newLine: null })
        continue
      }
    }

    if (raw.startsWith("\\")) {
      parsed.push({ kind: "no_newline", raw, text: raw, oldLine: null, newLine: null })
      continue
    }

    if (raw.startsWith("-")) {
      const currentOld = oldLine !== null && oldLine > 0 ? oldLine : null
      if (oldLine !== null) oldLine += 1
      parsed.push({
        kind: "delete",
        raw,
        text: raw.slice(1),
        oldLine: currentOld,
        newLine: null,
      })
      continue
    }

    if (raw.startsWith("+")) {
      const currentNew = newLine !== null && newLine > 0 ? newLine : null
      if (newLine !== null) newLine += 1
      parsed.push({
        kind: "add",
        raw,
        text: raw.slice(1),
        oldLine: null,
        newLine: currentNew,
      })
      continue
    }

    // 上下文行（标准以空格开头；容错保留空行）
    const currentOld = oldLine !== null && oldLine > 0 ? oldLine : null
    const currentNew = newLine !== null && newLine > 0 ? newLine : null
    if (oldLine !== null) oldLine += 1
    if (newLine !== null) newLine += 1
    parsed.push({
      kind: "context",
      raw,
      text: raw.startsWith(" ") ? raw.slice(1) : raw,
      oldLine: currentOld,
      newLine: currentNew,
    })
  }

  return parsed
}

/**
 * 将已解析的 unified diff 行列表转换为左右并排（Split）对齐行：
 * - 连续的删除块与新增块逐行配对，数量不等时较短一侧自动补空占位；
 * - `\ No newline at end of file` 若夹在成对 `-` / `+` 之间，延后到该配对块结束后输出，不打断对齐。
 */
export function buildSplitDiffRows(unifiedLines: ParsedUnifiedDiffLine[]): SplitDiffRow[] {
  const rows: SplitDiffRow[] = []
  let pendingDeletes: ParsedUnifiedDiffLine[] = []
  let pendingAdds: ParsedUnifiedDiffLine[] = []
  let deferredNoNewlines: ParsedUnifiedDiffLine[] = []
  let rowSeq = 0

  function flushPairs() {
    if (pendingDeletes.length > 0 || pendingAdds.length > 0) {
      const pairCount = Math.max(pendingDeletes.length, pendingAdds.length)
      for (let i = 0; i < pairCount; i += 1) {
        const del = pendingDeletes[i]
        const add = pendingAdds[i]
        rows.push({
          kind: "pair",
          key: `pair-${rowSeq++}`,
          left: del
            ? { kind: "delete", lineNumber: del.oldLine, text: del.text }
            : { kind: "empty", lineNumber: null, text: "" },
          right: add
            ? { kind: "add", lineNumber: add.newLine, text: add.text }
            : { kind: "empty", lineNumber: null, text: "" },
        })
      }
      pendingDeletes = []
      pendingAdds = []
    }
    if (deferredNoNewlines.length > 0) {
      for (const note of deferredNoNewlines) {
        rows.push({
          kind: "no_newline",
          key: `no-nl-${rowSeq++}`,
          raw: note.raw,
        })
      }
      deferredNoNewlines = []
    }
  }

  for (const line of unifiedLines) {
    if (line.kind === "delete") {
      if (pendingAdds.length > 0) flushPairs()
      pendingDeletes.push(line)
      continue
    }

    if (line.kind === "add") {
      pendingAdds.push(line)
      continue
    }

    if (line.kind === "no_newline") {
      if (pendingDeletes.length > 0 || pendingAdds.length > 0) {
        deferredNoNewlines.push(line)
      } else {
        rows.push({
          kind: "no_newline",
          key: `no-nl-${rowSeq++}`,
          raw: line.raw,
        })
      }
      continue
    }

    flushPairs()

    if (line.kind === "context") {
      rows.push({
        kind: "pair",
        key: `ctx-${rowSeq++}`,
        left: { kind: "context", lineNumber: line.oldLine, text: line.text },
        right: { kind: "context", lineNumber: line.newLine, text: line.text },
      })
      continue
    }

    rows.push({
      kind: line.kind === "hunk" ? "hunk" : "meta",
      key: `${line.kind}-${rowSeq++}`,
      raw: line.raw,
    })
  }

  flushPairs()
  return rows
}
