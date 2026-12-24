import * as React from "react"
import { Columns2Icon, Rows2Icon } from "lucide-react"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  buildSplitDiffRows,
  parseDiffLines,
  readStoredDiffViewMode,
  writeStoredDiffViewMode,
  type DiffViewMode,
  type SplitDiffCell,
} from "@/lib/code-diff"
import { cn } from "@/lib/utils"

const DESKTOP_SPLIT_MEDIA_QUERY = "(min-width: 1024px)"

/**
 * 响应视口断点与持久化偏好的 Diff 视图模式 Hook：
 * - `lg+`（>=1024px）默认采用双排对比（Split），支持切换单排并持久化至 localStorage；
 * - `<1024px` 窄屏自动回退为单排（Unified），避免双列挤压导致代码不可读。
 */
export function useDiffViewPreference() {
  const [preference, setPreferenceState] = React.useState<DiffViewMode>(() =>
    readStoredDiffViewMode()
  )
  const [isDesktopWide, setIsDesktopWide] = React.useState<boolean>(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return true
    }
    return window.matchMedia(DESKTOP_SPLIT_MEDIA_QUERY).matches
  })

  React.useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return
    const mql = window.matchMedia(DESKTOP_SPLIT_MEDIA_QUERY)
    const update = () => setIsDesktopWide(mql.matches)
    update()
    mql.addEventListener("change", update)
    return () => mql.removeEventListener("change", update)
  }, [])

  const setPreference = React.useCallback((next: DiffViewMode) => {
    setPreferenceState(next)
    writeStoredDiffViewMode(next)
  }, [])

  const effectiveMode: DiffViewMode = isDesktopWide ? preference : "unified"

  return {
    preference,
    effectiveMode,
    isDesktopWide,
    setPreference,
  }
}

/** 仅在 `lg+` 桌面宽度展示的「双排 / 单排」切换分段控件。 */
export function DiffViewModeToggle({
  mode,
  onChange,
  className,
}: {
  mode: DiffViewMode
  onChange: (mode: DiffViewMode) => void
  className?: string
}) {
  return (
    <ToggleGroup
      variant="outline"
      size="sm"
      spacing={0}
      aria-label="Diff 视图模式"
      className={cn("hidden lg:inline-flex", className)}
      value={[mode]}
      onValueChange={(values) => {
        const next = values[0] as DiffViewMode | undefined
        if (next === "split" || next === "unified") {
          onChange(next)
        }
      }}
    >
      <ToggleGroupItem value="split" aria-label="双排对比">
        <Columns2Icon className="size-3.5" />
        <span>双排</span>
      </ToggleGroupItem>
      <ToggleGroupItem value="unified" aria-label="单排统一">
        <Rows2Icon className="size-3.5" />
        <span>单排</span>
      </ToggleGroupItem>
    </ToggleGroup>
  )
}

function splitCellGutterClass(kind: SplitDiffCell["kind"]): string {
  switch (kind) {
    case "delete":
      return "bg-destructive/12 text-destructive/80"
    case "add":
      return "bg-success/12 text-success"
    case "empty":
      return "bg-muted/35 text-transparent"
    default:
      return "text-muted-foreground/55"
  }
}

function splitCellBodyClass(kind: SplitDiffCell["kind"]): string {
  switch (kind) {
    case "delete":
      return "bg-destructive/15 text-foreground"
    case "add":
      return "bg-success/15 text-foreground"
    case "empty":
      return "bg-muted/35"
    default:
      return "text-foreground"
  }
}

function splitCellPrefix(kind: SplitDiffCell["kind"]): string {
  if (kind === "delete") return "-"
  if (kind === "add") return "+"
  return " "
}

export interface CodeDiffViewerProps {
  diff: string
  cursor?: number
  oldLineStart?: number
  newLineStart?: number
  maxLines?: number
  mode: DiffViewMode
  wrapLines: boolean
  className?: string
}

/**
 * 共享代码 Diff 渲染器：
 * - 支持 Split（左右双排对齐）与 Unified（单排）两种视图，并严格受限于单页行数上限；
 * - 透传分页 `oldLineStart`/`newLineStart` 确保跨页行号连续准确。
 */
export function CodeDiffViewer({
  diff,
  cursor = 0,
  oldLineStart,
  newLineStart,
  maxLines = 300,
  mode,
  wrapLines,
  className,
}: CodeDiffViewerProps) {
  const parsedLines = React.useMemo(
    () => parseDiffLines(diff, { cursor, oldLineStart, newLineStart, maxLines }),
    [diff, cursor, oldLineStart, newLineStart, maxLines]
  )

  const splitRows = React.useMemo(
    () => (mode === "split" ? buildSplitDiffRows(parsedLines) : null),
    [mode, parsedLines]
  )

  if (mode === "split" && splitRows) {
    return (
      <table
        className={cn(
          "border-collapse font-mono text-xs leading-relaxed",
          wrapLines ? "w-full table-fixed" : "min-w-full",
          className
        )}
      >
        <colgroup>
          <col className="w-11" />
          <col className="w-1/2" />
          <col className="w-11" />
          <col className="w-1/2" />
        </colgroup>
        <tbody>
          {splitRows.map((row) => {
            if (row.kind !== "pair") {
              const isHunk = row.kind === "hunk"
              return (
                <tr
                  key={row.key}
                  className={isHunk ? "border-y border-border/50 bg-muted/60" : "bg-muted/25"}
                >
                  <td
                    colSpan={4}
                    className={cn(
                      "px-3 text-[11px]",
                      isHunk ? "py-1 text-muted-foreground" : "py-0.5 text-muted-foreground/80",
                      wrapLines ? "break-words [overflow-wrap:anywhere]" : "whitespace-pre"
                    )}
                  >
                    {row.raw}
                  </td>
                </tr>
              )
            }

            const { left, right } = row
            return (
              <tr key={row.key} className="align-top">
                <td
                  className={cn(
                    "w-11 border-r border-border/40 px-2 py-0.5 text-right text-[11px] tabular-nums select-none",
                    splitCellGutterClass(left.kind)
                  )}
                >
                  {left.lineNumber ?? ""}
                </td>
                <td
                  className={cn(
                    "border-r border-border/60 px-2.5 py-0.5",
                    wrapLines
                      ? "whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
                      : "whitespace-pre",
                    splitCellBodyClass(left.kind)
                  )}
                >
                  {left.kind === "empty" ? (
                    " "
                  ) : (
                    <>
                      <span
                        aria-hidden="true"
                        className="mr-1.5 inline-block w-2.5 text-muted-foreground/70 select-none"
                      >
                        {splitCellPrefix(left.kind)}
                      </span>
                      {left.text || " "}
                    </>
                  )}
                </td>
                <td
                  className={cn(
                    "w-11 border-r border-border/40 px-2 py-0.5 text-right text-[11px] tabular-nums select-none",
                    splitCellGutterClass(right.kind)
                  )}
                >
                  {right.lineNumber ?? ""}
                </td>
                <td
                  className={cn(
                    "px-2.5 py-0.5",
                    wrapLines
                      ? "whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
                      : "whitespace-pre",
                    splitCellBodyClass(right.kind)
                  )}
                >
                  {right.kind === "empty" ? (
                    " "
                  ) : (
                    <>
                      <span
                        aria-hidden="true"
                        className="mr-1.5 inline-block w-2.5 text-muted-foreground/70 select-none"
                      >
                        {splitCellPrefix(right.kind)}
                      </span>
                      {right.text || " "}
                    </>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    )
  }

  return (
    <div
      className={cn(
        "py-2 font-mono text-xs leading-relaxed",
        wrapLines ? "w-full min-w-0" : "w-max min-w-full",
        className
      )}
    >
      {parsedLines.map((line, i) => (
        <div
          key={`${cursor}-${i}`}
          className={cn(
            "flex items-start",
            wrapLines ? "w-full min-w-0" : "w-max min-w-full",
            line.kind === "add" && "bg-success/15 text-foreground",
            line.kind === "delete" && "bg-destructive/15 text-destructive",
            line.kind === "hunk" && "border-y border-border/50 bg-muted/50 text-muted-foreground",
            (line.kind === "meta" || line.kind === "no_newline") && "text-muted-foreground/80"
          )}
        >
          <span className="w-10 shrink-0 px-1.5 py-0.5 text-right text-[11px] text-muted-foreground/55 tabular-nums select-none">
            {line.oldLine ?? ""}
          </span>
          <span className="w-10 shrink-0 border-r border-border/40 px-1.5 py-0.5 text-right text-[11px] text-muted-foreground/55 tabular-nums select-none">
            {line.newLine ?? ""}
          </span>
          <span
            className={cn(
              "min-w-0 flex-1 px-3 py-0.5",
              wrapLines
                ? "whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
                : "whitespace-pre"
            )}
          >
            {line.raw || " "}
          </span>
        </div>
      ))}
    </div>
  )
}
