import * as React from "react"
import { ArrowRightIcon, ChevronRightIcon, RotateCcwIcon, SearchIcon } from "lucide-react"

import { MemoryScopeBadge } from "@/components/memory-governance/memory-domain-badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import type { DreamMergeRecord, DreamRunFilter, DreamRunRecord } from "@/lib/memory-api"
import { cn } from "@/lib/utils"
import {
  formatDreamDurationMs,
  formatDreamShortTime,
  formatDreamTokenCompact,
} from "./memory-dream-helpers"

const FILTER_OPTIONS: Array<{ value: DreamRunFilter; label: string }> = [
  { value: "all", label: "全部批次" },
  { value: "active", label: "生效中" },
  { value: "merged", label: "有合并" },
  { value: "reverted", label: "已回滚" },
]

function isRunReverted(run: DreamRunRecord): boolean {
  if (run.rolledBack) return true
  if (run.merges && run.merges.length > 0) {
    return run.merges.every((m) => m.rolledBack)
  }
  return false
}

function isMergeSyncPending(merge: DreamMergeRecord): boolean {
  return Boolean(
    merge.syncPending ||
      merge.targetEntry.syncPending ||
      merge.sourceEntries.some((s) => s.syncPending),
  )
}

function isRunSyncPending(run: DreamRunRecord): boolean {
  if (run.syncPending) return true
  if (run.merges && run.merges.some(isMergeSyncPending)) return true
  return false
}

function DreamSyncPendingBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2 py-0.5 text-xs font-medium text-warning-foreground">
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      <span>待同步</span>
    </span>
  )
}

export function DreamLogsSection({
  runs,
  loading,
  filter,
  searchQuery,
  hasMore,
  loadingMore,
  loadingRunId,
  rollingBackKey,
  disabledActions,
  onFilterChange,
  onSearchChange,
  onExpandRun,
  onLoadMore,
  onRequestRollbackMerge,
  onRequestRollbackRun,
}: {
  runs: DreamRunRecord[]
  loading: boolean
  filter: DreamRunFilter
  searchQuery: string
  hasMore: boolean
  loadingMore: boolean
  loadingRunId: string | null
  rollingBackKey: string | null
  disabledActions?: boolean
  onFilterChange: (next: DreamRunFilter) => void
  onSearchChange: (next: string) => void
  onExpandRun: (runId: string) => void
  onLoadMore: () => void
  onRequestRollbackMerge: (run: DreamRunRecord, merge: DreamMergeRecord) => void
  onRequestRollbackRun: (run: DreamRunRecord) => void
}) {
  const [expandedIds, setExpandedIds] = React.useState<Record<string, boolean>>({})
  const autoExpandedRef = React.useRef(false)

  // 首次有运行记录时自动展开最新一条并懒加载其 merges[] 对比细节
  React.useEffect(() => {
    if (autoExpandedRef.current || runs.length === 0) return
    autoExpandedRef.current = true
    const first = runs[0]
    if (first) {
      setExpandedIds({ [first.runId]: true })
      if (first.merges === undefined) {
        onExpandRun(first.runId)
      }
    }
  }, [onExpandRun, runs])

  const filteredRuns = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return runs.filter((run) => {
      const reverted = isRunReverted(run)
      if (filter === "active" && reverted) return false
      if (filter === "merged" && run.mergedClusters <= 0) return false
      if (filter === "reverted" && !reverted) return false
      if (q) {
        const mergeHay = (run.merges ?? [])
          .map((m) => `${m.mergeId} ${m.targetEntry.title} ${m.targetEntry.uri ?? ""} ${m.reason}`)
          .join(" ")
        const hay = `${run.runId} ${run.model ?? ""} ${run.trigger ?? ""} ${mergeHay}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [filter, runs, searchQuery])

  const toggleExpand = (run: DreamRunRecord) => {
    const nextOpen = !expandedIds[run.runId]
    setExpandedIds((prev) => ({ ...prev, [run.runId]: nextOpen }))
    if (nextOpen && run.merges === undefined) {
      onExpandRun(run.runId)
    }
  }

  return (
    <section className="tonal-form">
      <h3 className="mb-2 px-1 text-xs font-medium text-muted-foreground">整理记录</h3>
      <div className="tonal-surface rounded-xl p-4 sm:px-5">

        <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
          <div className="inline-flex flex-wrap gap-1.5" role="group" aria-label="记录筛选">
            {FILTER_OPTIONS.map((opt) => {
              const active = filter === opt.value
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onFilterChange(opt.value)}
                  className={cn(
                    "rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
                    active
                      ? "bg-primary text-primary-foreground"
                      : "bg-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                  )}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>

          <div className="relative w-full sm:w-[220px]">
            <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="搜索合并标题、路径或批次号…"
              className="h-8 pl-8 text-xs"
            />
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
            <Spinner />
            <span>正在加载整理记录…</span>
          </div>
        ) : filteredRuns.length === 0 ? (
          <div className="py-7 text-center text-xs text-muted-foreground">
            暂无匹配的整理记录
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {filteredRuns.map((run) => {
              const expanded = Boolean(expandedIds[run.runId])
              const reverted = isRunReverted(run)
              const durationText = formatDreamDurationMs(run.durationMs)
              const firstMerge = run.merges?.[0]
              const runTitle = firstMerge
                ? run.merges && run.merges.length > 1
                  ? `${firstMerge.targetEntry.title} 等 ${run.merges.length} 组`
                  : firstMerge.targetEntry.title
                : run.dryRun
                  ? `预演扫描（${run.scannedCount} 条候选）`
                  : `定时整理 · 扫描 ${run.scannedCount} 条`
              const canRollbackRun =
                !reverted &&
                run.mergedClusters > 0 &&
                !run.dryRun &&
                (run.merges === undefined || run.merges.some((m) => !m.rolledBack))

              return (
                <article
                  key={run.runId}
                  className={cn(
                    "overflow-hidden rounded-xl transition-colors",
                    expanded ? "bg-muted" : "bg-muted/60",
                    reverted && "opacity-75",
                  )}
                >
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => toggleExpand(run)}
                    className="flex w-full flex-col gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-muted/50 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
                  >
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 sm:gap-2.5">
                      <span className="w-[88px] shrink-0 text-xs text-muted-foreground tabular-nums">
                        {formatDreamShortTime(run.startedAt)}
                      </span>
                      {firstMerge && <MemoryScopeBadge scope={firstMerge.scope} />}
                      <span
                        className={cn(
                          "min-w-0 truncate text-sm font-medium text-foreground",
                          reverted && "line-through text-muted-foreground",
                        )}
                      >
                        {runTitle}
                      </span>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-2.5 text-xs text-muted-foreground">
                      <span className="tabular-nums">
                        {run.archivedSources} 条 → {run.mergedClusters} 组
                      </span>
                      {typeof run.avgSimilarity === "number" && (
                        <span className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-foreground/85 tabular-nums">
                          平均相似度 {run.avgSimilarity.toFixed(2)}
                        </span>
                      )}
                      <span className="font-mono tabular-nums">
                        {`节省 ${formatDreamTokenCompact(run.estimatedTokensSaved)} tok`}
                      </span>
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-xs font-medium",
                          reverted
                            ? "bg-muted text-muted-foreground"
                            : run.status === "failed"
                              ? "bg-destructive-soft text-destructive-foreground"
                              : "bg-success-soft text-success-foreground",
                        )}
                      >
                        {reverted ? "已回滚" : run.status === "failed" ? "失败" : "已生效"}
                      </span>
                      {isRunSyncPending(run) && <DreamSyncPendingBadge />}
                      <ChevronRightIcon
                        className={cn(
                          "size-3.5 text-muted-foreground transition-transform duration-200",
                          expanded && "rotate-90",
                        )}
                      />
                    </div>
                  </button>

                  {expanded && (
                    <div className="mx-3.5 space-y-3.5 border-t border-border/45 py-3.5">
                      {loadingRunId === run.runId ? (
                        <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
                          <Spinner />
                          <span>正在加载本批次明细…</span>
                        </div>
                      ) : !run.merges || run.merges.length === 0 ? (
                        <div className="rounded-lg bg-muted/35 px-3.5 py-4 text-center text-xs text-muted-foreground">
                          本批次无合并记录（共扫描 {run.scannedCount} 条）
                        </div>
                      ) : (
                        <div className="space-y-4">
                          {run.merges.map((merge) => (
                            <div
                              key={merge.mergeId}
                              className={cn(
                                "rounded-xl bg-card p-3 space-y-2.5",
                                merge.rolledBack && "opacity-75",
                              )}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                <div className="flex flex-wrap items-center gap-2">
                                  <MemoryScopeBadge scope={merge.scope} />
                                  <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-foreground/85 tabular-nums">
                                    {`平均相似度 ${merge.avgSimilarity.toFixed(2)} · 最高 ${merge.maxSimilarity.toFixed(2)}`}
                                  </span>
                                  {(merge.syncPending || merge.targetEntry.syncPending) && (
                                    <DreamSyncPendingBadge />
                                  )}
                                </div>
                                <span className="text-xs text-muted-foreground tabular-nums">
                                  {`估算节省 ${formatDreamTokenCompact(merge.savedTokensEstimate)} tok`}
                                </span>
                              </div>

                              <div className="grid grid-cols-1 items-stretch gap-2.5 lg:grid-cols-[minmax(0,1fr)_44px_minmax(0,1fr)]">
                                {/* 左：原始记忆 */}
                                <div>
                                  <div className="mb-2 flex items-center justify-between text-xs font-medium text-muted-foreground">
                                    <span>原始记忆（{merge.sourceEntries.length} 条）</span>
                                    <span>{merge.rolledBack ? "已恢复生效" : "已归档快照"}</span>
                                  </div>
                                  <div className="flex flex-col gap-2">
                                    {merge.sourceEntries.map((src) => (
                                      <div
                                        key={src.id}
                                        className="rounded-lg bg-muted/45 px-3 py-2.5"
                                      >
                                        <div className="mb-1 flex items-center justify-between gap-2">
                                          <span className="text-xs font-semibold text-foreground">
                                            {src.title}
                                          </span>
                                          <div className="flex shrink-0 items-center gap-1.5">
                                            {src.syncPending && <DreamSyncPendingBadge />}
                                            {typeof src.similarity === "number" && (
                                              <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium text-foreground/85 tabular-nums">
                                                相似度 {src.similarity.toFixed(2)}
                                              </span>
                                            )}
                                          </div>
                                        </div>
                                        {(src.body || src.abstract) && (
                                          <p className="text-xs leading-relaxed text-muted-foreground">
                                            {src.body || src.abstract}
                                          </p>
                                        )}
                                        {(src.relatedPaths?.length || src.createdAt) && (
                                          <div className="mt-1.5 flex flex-wrap gap-2.5 text-xs text-muted-foreground">
                                            {src.relatedPaths?.[0] && (
                                              <span className="font-mono">{src.relatedPaths[0]}</span>
                                            )}
                                            {src.createdAt && (
                                              <span className="tabular-nums">
                                                {formatDreamShortTime(src.createdAt)}
                                              </span>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                </div>

                                {/* 中：合并指向 */}
                                <div className="flex flex-row items-center justify-center gap-1.5 py-1 text-foreground/75 lg:flex-col">
                                  <span
                                    className="inline-flex size-8 items-center justify-center rounded-full bg-muted"
                                    aria-hidden="true"
                                  >
                                    <ArrowRightIcon className="size-3.5 rotate-90 lg:rotate-0" />
                                  </span>
                                  <span className="text-center text-xs leading-tight text-muted-foreground">
                                    合并为
                                  </span>
                                </div>

                                {/* 右：合并结果 */}
                                <div className="flex flex-col">
                                  <div className="mb-2 flex items-center justify-between text-xs font-medium text-muted-foreground">
                                    <span className="inline-flex items-center gap-1.5">
                                      <span>合并结果（1 条）</span>
                                      {merge.targetEntry.syncPending && <DreamSyncPendingBadge />}
                                    </span>
                                  </div>
                                  <div className="flex flex-1 flex-col gap-2 rounded-lg bg-card px-3.5 py-3">
                                    {merge.targetEntry.uri && (
                                      <div className="break-all font-mono text-xs text-muted-foreground">
                                        {merge.targetEntry.uri}
                                      </div>
                                    )}
                                    <h4 className="text-sm font-semibold text-foreground">
                                      {merge.targetEntry.title}
                                    </h4>
                                    {(merge.targetEntry.body || merge.targetEntry.abstract) && (
                                      <p className="whitespace-pre-line text-xs leading-relaxed text-foreground/85">
                                        {merge.targetEntry.body || merge.targetEntry.abstract}
                                      </p>
                                    )}
                                    <div className="mt-auto rounded-lg bg-muted/55 px-2.5 py-2 text-xs leading-relaxed text-muted-foreground">
                                      <strong className="text-foreground/90">合并说明：</strong>
                                      <span>{merge.reason}</span>
                                    </div>
                                  </div>
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                                {merge.rolledBack ? (
                                  <span className="text-xs text-muted-foreground">
                                    该条已回滚恢复
                                  </span>
                                ) : (
                                  <Button
                                    size="xs"
                                    variant="secondary"
                                    disabled={
                                      disabledActions ||
                                      rollingBackKey === `merge:${merge.mergeId}` ||
                                      rollingBackKey === `run:${run.runId}`
                                    }
                                    className="border-destructive-border text-destructive hover:bg-destructive-soft hover:text-destructive"
                                    onClick={() => onRequestRollbackMerge(run, merge)}
                                  >
                                    {rollingBackKey === `merge:${merge.mergeId}` ? (
                                      <Spinner data-icon="inline-start" />
                                    ) : (
                                      <RotateCcwIcon className="size-3.5" />
                                    )}
                                    回滚此条
                                  </Button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-border pt-2.5 text-xs text-muted-foreground">
                        <span className="inline-flex flex-wrap items-center gap-1">
                          <span>批次：</span>
                          <span className="font-mono">{run.runId}</span>
                          {run.model && (
                            <>
                              <span>·</span>
                              <span>执行模型：</span>
                              <span className="font-mono">{run.model}</span>
                            </>
                          )}
                          {durationText && (
                            <>
                              <span>·</span>
                              <span className="tabular-nums">{`耗时 ${durationText}`}</span>
                            </>
                          )}
                          <span>·</span>
                          <span>已跳过置顶记忆</span>
                        </span>

                        {reverted ? (
                          <span>本批次已回滚，原始记忆已恢复</span>
                        ) : (
                          canRollbackRun && (
                            <Button
                              size="xs"
                              variant="secondary"
                              disabled={
                                disabledActions || rollingBackKey === `run:${run.runId}`
                              }
                              className="border-destructive-border text-destructive hover:bg-destructive-soft hover:text-destructive"
                              onClick={() => onRequestRollbackRun(run)}
                            >
                              {rollingBackKey === `run:${run.runId}` ? (
                                <Spinner data-icon="inline-start" />
                              ) : (
                                <RotateCcwIcon className="size-3.5" />
                              )}
                              回滚本批次
                            </Button>
                          )
                        )}
                      </div>
                    </div>
                  )}
                </article>
              )
            })}

            {hasMore && (
              <div className="flex justify-center pt-2">
                <Button size="sm" variant="secondary" disabled={loadingMore} onClick={onLoadMore}>
                  {loadingMore && <Spinner data-icon="inline-start" />}
                  加载更多批次
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
