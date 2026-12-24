import * as React from "react"
import { ChevronDownIcon, ChevronRightIcon, FileDiffIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card"
import { Progress, ProgressLabel, ProgressValue } from "@/components/ui/progress"
import { cn } from "@/lib/utils"
import type { SessionWorkbenchFileChange, TurnFileChangeSummary } from "@/lib/sessions-api"

const DEFAULT_VISIBLE_LIMIT = 12

const STATUS_META: Record<string, { badge: string; label: string; className: string }> = {
  added: {
    badge: "A",
    label: "新增",
    className: "bg-success-soft text-success-foreground",
  },
  modified: {
    badge: "M",
    label: "修改",
    className: "bg-info-soft text-info-foreground",
  },
  deleted: {
    badge: "D",
    label: "删除",
    className: "bg-destructive-soft text-destructive-foreground",
  },
  renamed: {
    badge: "R",
    label: "重命名",
    className: "bg-warning-soft text-warning-foreground",
  },
  unknown: {
    badge: "•",
    label: "改动",
    className: "bg-muted text-muted-foreground",
  },
}

function splitFilePath(filePath: string): { name: string; directory: string } {
  const normalized = String(filePath || "")
    .replaceAll("\\", "/")
    .replace(/^\/+|\/+$/g, "")
  const segments = normalized.split("/").filter(Boolean)
  const name = segments.pop() || normalized || "--"
  return { name, directory: segments.join("/") }
}

function formatCompactTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return String(n)
}

/**
 * 输入栏上下文窗口进度指示器：
 * 工具栏保留紧凑环形进度 + 百分比，悬停展开原生 HoverCard + Progress 展示详细 Token 占比。
 */
export function ContextUsageRing({
  usedTokens,
  contextWindow,
  className,
}: {
  usedTokens: number
  contextWindow: number
  className?: string
}) {
  if (usedTokens <= 0 || contextWindow <= 0) return null
  const percent = Math.min(100, Math.round((usedTokens * 100) / contextWindow))
  const toneClass =
    percent >= 80
      ? "text-destructive"
      : percent >= 60
        ? "text-warning-foreground"
        : "text-muted-foreground"

  return (
    <HoverCard>
      <HoverCardTrigger
        render={
          <div
            role="status"
            tabIndex={0}
            aria-label={`上下文已用 ${percent}%`}
            className={cn(
              "inline-flex h-7 cursor-default items-center gap-1.5 rounded-full px-2 text-xs font-medium tabular-nums select-none transition-colors hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
              toneClass,
              className
            )}
          />
        }
      >
        <svg viewBox="0 0 20 20" className="size-4 shrink-0 -rotate-90" aria-hidden="true">
          <circle
            cx="10"
            cy="10"
            r="7.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            className="opacity-20"
          />
          <circle
            cx="10"
            cy="10"
            r="7.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray="100"
            strokeDashoffset={100 - percent}
            className="transition-[stroke-dashoffset] duration-300"
          />
        </svg>
        <span className="text-[11px]">{percent}%</span>
      </HoverCardTrigger>
      <HoverCardContent side="top" align="end" className="flex w-64 flex-col gap-2 p-3">
        <Progress value={percent} className="gap-2">
          <ProgressLabel className="text-xs">上下文窗口</ProgressLabel>
          <ProgressValue className="text-xs tabular-nums" />
        </Progress>
        <div className="flex items-center justify-between text-xs text-muted-foreground tabular-nums">
          <span>已使用 Token</span>
          <span>
            {formatCompactTokens(usedTokens)} / {formatCompactTokens(contextWindow)}
          </span>
        </div>
      </HoverCardContent>
    </HoverCard>
  )
}

/**
 * 逐轮修改文件列表卡片：展示「本轮改动 · N」、A/M/D/R 状态标、+N −M 行数统计，
 * 点击任意文件直接打开右侧 Diff 审阅抽屉。
 */
export function SessionTurnFilesCard({
  summary,
  fallbackCount,
  onOpenFile,
  onReviewAll,
  wrapFileRow,
  renderFileAction,
}: {
  summary?: TurnFileChangeSummary
  fallbackCount?: number
  onOpenFile: (file: SessionWorkbenchFileChange) => void
  onReviewAll: () => void
  wrapFileRow?: (file: SessionWorkbenchFileChange, rowNode: React.ReactNode) => React.ReactNode
  renderFileAction?: (file: SessionWorkbenchFileChange) => React.ReactNode
}) {
  const [collapsed, setCollapsed] = React.useState(false)
  const [showAll, setShowAll] = React.useState(false)

  const files = Array.isArray(summary?.files) ? summary.files : []
  const totalCount = Math.max(files.length, Number(summary?.totalCount) || 0, fallbackCount || 0)
  if (totalCount <= 0) return null

  const visibleFiles = showAll ? files : files.slice(0, DEFAULT_VISIBLE_LIMIT)
  const hiddenCount = Math.max(0, files.length - visibleFiles.length)
  const unavailableCount = Math.max(0, totalCount - files.length)

  return (
    <section className="mt-2.5 flex flex-col gap-1.5 rounded-xl bg-muted/40 p-2.5">
      <div className="flex items-center justify-between gap-2 px-1">
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="flex items-center gap-1.5 text-left text-xs font-medium text-foreground/85 transition-colors hover:text-foreground"
        >
          {collapsed ? (
            <ChevronRightIcon className="size-3.5 text-muted-foreground" />
          ) : (
            <ChevronDownIcon className="size-3.5 text-muted-foreground" />
          )}
          <FileDiffIcon className="size-3.5 text-muted-foreground" />
          <span>本轮改动 · {totalCount}</span>
        </button>

        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={onReviewAll}
          className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
        >
          审阅全部
        </Button>
      </div>

      {!collapsed && visibleFiles.length > 0 && (
        <div className="flex flex-col gap-0.5" role="list">
          {visibleFiles.map((file) => {
            const meta = STATUS_META[file.status || ""] || STATUS_META.unknown
            const { name, directory } = splitFilePath(file.path)
            const ins = Math.max(0, Number(file.insertions ?? file.additions) || 0)
            const del = Math.max(0, Number(file.deletions) || 0)
            const showCounts = (file.status || "unknown") !== "unknown" && (ins > 0 || del > 0)

            const rowNode = (
              <div
                key={file.path}
                role="listitem"
                className="group flex w-full items-center gap-1 rounded-lg transition-colors hover:bg-accent/70"
              >
                <button
                  type="button"
                  title={file.path}
                  onClick={() => onOpenFile(file)}
                  className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-xs"
                >
                  <span
                    title={meta.label}
                    className={cn(
                      "inline-flex size-4 shrink-0 items-center justify-center rounded text-[10px] font-bold",
                      meta.className
                    )}
                  >
                    {meta.badge}
                  </span>
                  <span className="flex min-w-0 flex-1 items-baseline gap-1.5 font-mono">
                    <span className="shrink-0 font-medium text-foreground">{name}</span>
                    {directory && (
                      <span className="truncate text-[11px] text-muted-foreground">{directory}</span>
                    )}
                  </span>
                  {showCounts && (
                    <span className="flex shrink-0 items-center gap-1 font-mono text-[11px] tabular-nums">
                      <span className="text-success-foreground">+{ins}</span>
                      <span className="text-destructive-foreground">−{del}</span>
                    </span>
                  )}
                </button>
                {renderFileAction ? renderFileAction(file) : null}
              </div>
            )

            return wrapFileRow ? (
              <React.Fragment key={file.path}>{wrapFileRow(file, rowNode)}</React.Fragment>
            ) : (
              rowNode
            )
          })}
        </div>
      )}

      {!collapsed && (hiddenCount > 0 || unavailableCount > 0) && (
        <div className="flex flex-wrap items-center gap-2 px-1 pt-0.5">
          {files.length > DEFAULT_VISIBLE_LIMIT && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => setShowAll((v) => !v)}
              className="h-6 px-2 text-[11px]"
            >
              {showAll ? "收起文件列表" : `展开其余 ${hiddenCount} 个文件`}
            </Button>
          )}
          {unavailableCount > 0 && (
            <span className="text-[11px] text-muted-foreground">
              另有 {unavailableCount} 个文件
            </span>
          )}
        </div>
      )}
    </section>
  )
}
