import { Empty } from "@/components/ui/empty"
import * as React from "react"
import {
  AlertTriangleIcon,
  CheckIcon,
  GitCommitHorizontalIcon,
  GitMergeIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
  Trash2Icon,
} from "lucide-react"

import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import { useI18n } from "@/lib/i18n"
import { GatewayApiError } from "@/lib/gateway-api"
import {
  memoryV2Api,
  type MemoryConflict,
  type ConflictAction,
  type MemoryEntrySummary,
  type StaleEntryItem,
} from "@/lib/memory-api"
import { cn } from "@/lib/utils"
import {
  MemoryKindBadge,
  MemoryPinnedBadge,
  MemoryScopeBadge,
  formatMemoryRelativeTime,
} from "./memory-domain-badge"

import { MemoryConflictActions } from "./memory-conflict-actions"

export function MemoryStaleConflictView(props: React.ComponentProps<typeof ConflictPanel>) {
  // 项目切换时销毁旧选择、确认弹窗和在途请求所属的视图。
  return <ConflictPanel key={props.projectId ?? ""} {...props} />
}

function ConflictPanel({
  refreshTick,
  projectId,
  onOpenEntry,
  onMutated,
}: {
  refreshTick: number
  projectId?: string
  onOpenEntry: (entry: MemoryEntrySummary) => void
  onMutated: () => void
}) {
  const { isEnglish } = useI18n()
  const [staleItems, setStaleItems] = React.useState<StaleEntryItem[]>([])
  const [conflicts, setConflicts] = React.useState<MemoryConflict[]>([])
  const [conflictTotal, setConflictTotal] = React.useState(0)
  const [checkedIds, setCheckedIds] = React.useState<string[]>([])
  const requestId = React.useRef(0)
  const [loading, setLoading] = React.useState(true)
  const [selectedIds, setSelectedIds] = React.useState<string[]>([])
  const [busyKey, setBusyKey] = React.useState<string | null>(null)

  const [confirmBatchForgetOpen, setConfirmBatchForgetOpen] = React.useState(false)
  const [singleForgetTarget, setSingleForgetTarget] = React.useState<StaleEntryItem | null>(null)
  const [overrideConflictTarget, setOverrideConflictTarget] = React.useState<{
    conflict: MemoryConflict
    strategy: "keep_new" | "merge"
  } | null>(null)

  const [mergingConflictId, setMergingConflictId] = React.useState<string | null>(null)
  const [mergedTitle, setMergedTitle] = React.useState("")
  const [mergedContent, setMergedContent] = React.useState("")

  const loadData = React.useCallback(async () => {
    const revision = ++requestId.current
    setLoading(true)
    try {
      const [staleRes, conflictRes] = await Promise.all([
        memoryV2Api.listStale({ projectId, limit: 50 }),
        memoryV2Api.listConflicts({ status: "open", projectId, limit: 50 }),
      ])
      if (revision !== requestId.current) return
      const eligible = new Set(conflictRes.items.filter((c) => !c.existingSnapshot.pinned).map((c) => c.id))
      setCheckedIds((prev) => prev.filter((id) => eligible.has(id)))
      setConflictTotal(conflictRes.total)
      setStaleItems(staleRes.items)
      setConflicts(conflictRes.items)
      setSelectedIds((prev) => prev.filter((id) => staleRes.items.some((i) => i.id === id)))
    } catch (error) {
      if (revision !== requestId.current) return
      toast.add({
        title: "加载异常记忆失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
    } finally {
      if (revision === requestId.current) setLoading(false)
    }
  }, [projectId])

  React.useEffect(() => {
    void loadData()
    const generation = requestId
    return () => { generation.current++ }
  }, [loadData, refreshTick])

  const selectedStaleItems = React.useMemo(
    () => staleItems.filter((item) => selectedIds.includes(item.id)),
    [selectedIds, staleItems],
  )
  const batchContainsPinned = selectedStaleItems.some((item) => item.pinned)

  const handleToggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }

  const handleToggleAll = () => {
    if (selectedIds.length === staleItems.length) {
      setSelectedIds([])
    } else {
      setSelectedIds(staleItems.map((i) => i.id))
    }
  }

  const handleRefreshSingle = async (item: StaleEntryItem) => {
    setBusyKey(`refresh:${item.id}`)
    try {
      await memoryV2Api.refreshBaseline(item.id, item.version)
      setStaleItems((prev) => prev.filter((i) => i.id !== item.id))
      onMutated()
      toast.add({
        title: "已确认仍然有效",
        description: `「${item.title}」的代码基线已更新至当前提交。`,
        type: "success",
      })
    } catch (error) {
      toast.add({
        title: "刷新基线失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
      void loadData()
    } finally {
      setBusyKey(null)
    }
  }

  const runForgetSingle = async (item: StaleEntryItem, confirmPinned = false) => {
    setBusyKey(`forget:${item.id}`)
    try {
      await memoryV2Api.forgetEntry(item.id, {
        version: item.version,
        confirmPinned,
      })
      setStaleItems((prev) => prev.filter((i) => i.id !== item.id))
      onMutated()
      toast.add({
        title: "已移入回收站",
        description: `「${item.title}」将在回收站保留 30 天。`,
        type: "info",
        timeout: 8000,
        actionProps: {
          children: (
            <span className="inline-flex items-center gap-1">
              <RotateCcwIcon className="size-3" />
              撤销
            </span>
          ),
          onClick: () => {
            void memoryV2Api.restoreEntry(item.id).then(() => {
              onMutated()
              void loadData()
            })
          },
        },
      })
    } catch (error) {
      toast.add({
        title: "遗忘失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
    } finally {
      setBusyKey(null)
      setSingleForgetTarget(null)
    }
  }

  const handleBatchRefresh = async () => {
    if (selectedIds.length === 0) return
    setBusyKey("batch-refresh")
    try {
      const res = await memoryV2Api.batchStale({
        action: "refresh_baseline",
        entryIds: selectedIds,
      })
      const okSet = new Set(res.succeededIds)
      setStaleItems((prev) => prev.filter((i) => !okSet.has(i.id)))
      setSelectedIds([])
      onMutated()
      toast.add({
        title: `已批量确认 ${res.succeededIds.length} 条记忆有效`,
        type: "success",
      })
    } catch (error) {
      toast.add({
        title: "批量更新失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
    } finally {
      setBusyKey(null)
    }
  }

  const runBatchForget = async () => {
    if (selectedIds.length === 0) return
    setBusyKey("batch-forget")
    try {
      const res = await memoryV2Api.batchStale({
        action: "forget",
        entryIds: selectedIds,
        confirmPinned: batchContainsPinned,
      })
      const okSet = new Set(res.succeededIds)
      setStaleItems((prev) => prev.filter((i) => !okSet.has(i.id)))
      setSelectedIds([])
      setConfirmBatchForgetOpen(false)
      onMutated()
      toast.add({
        title: `已批量遗忘 ${res.succeededIds.length} 条过期记忆`,
        description: "30 天内可在回收站恢复。",
        type: "info",
        timeout: 8000,
        actionProps:
          res.succeededIds.length > 0
            ? {
                children: (
                  <span className="inline-flex items-center gap-1">
                    <RotateCcwIcon className="size-3" />
                    撤销
                  </span>
                ),
                onClick: () => {
                  void memoryV2Api.batchRestore(res.succeededIds).then(() => {
                    onMutated()
                    void loadData()
                  })
                },
              }
            : undefined,
      })
    } catch (error) {
      toast.add({
        title: "批量遗忘失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
    } finally {
      setBusyKey(null)
    }
  }

  const executeConflictResolve = async (
    conflict: MemoryConflict,
    strategy: ConflictAction | "merge",
    confirmOverridePinned = false,
  ) => {
    if (busyKey) return
    setBusyKey(`conflict:${conflict.id}`)
    try {
      await memoryV2Api.resolveConflict(conflict.id, {
        strategy,
        expectedExistingVersion: conflict.existingSnapshot.version,
        mergedTitle: strategy === "merge" ? mergedTitle.trim() : undefined,
        mergedContent: strategy === "merge" ? mergedContent : undefined,
        blockIncomingSimilar: strategy === "keep_old",
        confirmOverridePinned,
      })
      setConflicts((prev) => prev.filter((c) => c.id !== conflict.id))
      setMergingConflictId(null)
      setOverrideConflictTarget(null)
      onMutated()
      toast.add({
        title: "冲突已解决",
        description:
          strategy === "keep_both"
            ? (isEnglish ? "Both memories were kept." : "已保留新旧两条记忆。")
            : strategy === "keep_old"
            ? "已保留原有记忆并忽略冲突草稿。"
            : strategy === "keep_new"
              ? "已用新版结论更新原有记忆。"
              : "已按合并结果更新记忆。",
        type: "success",
      })
    } catch (error) {
      if (
        error instanceof GatewayApiError &&
        error.code === "memory_pinned_confirm_required" &&
        (strategy === "keep_new" || strategy === "merge")
      ) {
        setOverrideConflictTarget({ conflict, strategy })
        void loadData()
        return
      }
      if (error instanceof GatewayApiError && error.code === "memory_version_conflict") {
        await loadData()
        toast.add({
          title: "原记忆已更新",
          description: "已同步最新记忆版本，请确认内容后再次点击操作。",
          type: "warning",
        })
        return
      }
      toast.add({
        title: "处理冲突失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
      void loadData()
    } finally {
      setBusyKey(null)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-muted-foreground gap-2 text-sm">
        <Spinner />
        <span>正在检查冲突与代码保鲜状态…</span>
      </div>
    )
  }

  if (staleItems.length === 0 && conflicts.length === 0) {
    return (
      <Empty className="tonal-surface border-0 flex flex-col items-center justify-center py-14 text-center gap-3">
          <div className="size-11 rounded-full bg-success-soft text-success-foreground flex items-center justify-center">
            <ShieldCheckIcon className="size-5" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-medium text-foreground">知识库保持健康，暂无冲突或过期记忆</p>
          </div>
        </Empty>
    )
  }

  return (
    <div className="space-y-6 pb-16">
      {/* 规则冲突裁决区 */}
      {conflicts.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <GitMergeIcon className="size-4 text-destructive-foreground" />
              <h3 className="px-1 text-xs font-medium text-muted-foreground">{isEnglish ? "Rule conflicts" : "规则冲突"} ({conflictTotal})</h3>
            </div>
          </div>
          <MemoryConflictActions
            conflicts={conflicts}
            total={conflictTotal}
            projectId={projectId}
            selected={checkedIds}
            setSelected={setCheckedIds}
            disabled={!!mergingConflictId}
            busyKey={busyKey}
            setBusyKey={setBusyKey}
            onMutated={onMutated}
          />

          <div className="space-y-4">
            {conflicts.map((conflict) => {
              const isMerging = mergingConflictId === conflict.id
              const isBusy = busyKey === `conflict:${conflict.id}`
              const locked = !!busyKey || (!!mergingConflictId && !isMerging)
              const checked = checkedIds.includes(conflict.id)
              const decision = conflict.autoDecision
              const advice = {
                keep_both: isEnglish ? "Keep both" : "两者共存",
                replace: isEnglish ? "Use incoming" : "采用新条",
                keep_existing: isEnglish ? "Keep existing" : "保留旧条",
              }
              return (
                <Card variant="surface" key={conflict.id} className="min-w-0">
                  <CardHeader className="pb-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Checkbox
                          aria-label={`${isEnglish ? "Select" : "选择"} ${conflict.existingSnapshot.title}`}
                          checked={checked}
                          disabled={!!busyKey || !!mergingConflictId || conflict.existingSnapshot.pinned}
                          onCheckedChange={(next) => setCheckedIds((prev) =>
                            next ? [...prev, conflict.id] : prev.filter((id) => id !== conflict.id),
                          )}
                        />
                        <MemoryScopeBadge scope={conflict.scope} />
                        <Badge variant="destructive" className="text-[11px] rounded-[5px]">
                          内容冲突
                        </Badge>
                        {conflict.existingSnapshot.pinned && <MemoryPinnedBadge pinned />}
                        <span className="text-xs text-muted-foreground">
                          {formatMemoryRelativeTime(conflict.createdAt)}
                        </span>
                      </div>
                    </div>
                    <CardDescription className="text-xs text-foreground/80">
                      冲突原因：{conflict.conflictReason}
                      {conflict.overlapPaths.length > 0 &&
                        ` · 重合路径：${conflict.overlapPaths.join(", ")}`}
                    </CardDescription>
                    {decision && (
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <Badge variant="secondary">
                          {isEnglish ? "Suggested · " : "建议 · "}{advice[decision.verdict]}
                        </Badge>
                        <span className="min-w-0 break-words">{decision.reason}</span>
                      </div>
                    )}
                  </CardHeader>

                  <CardContent className="space-y-3">
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                      <div className="rounded-lg bg-muted/60 p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-foreground">
                            已有记忆：{conflict.existingSnapshot.title}
                          </span>
                          <Badge variant="outline" className="text-[11px]">
                            命中 {conflict.existingSnapshot.hitCount} 次
                          </Badge>
                        </div>
                        <pre className="text-xs text-muted-foreground whitespace-pre-wrap break-words font-sans leading-relaxed max-h-48 overflow-auto">
                          {conflict.existingSnapshot.content}
                        </pre>
                      </div>

                      <div className="rounded-lg bg-info-soft/20 p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-foreground">
                            新发现建议：{conflict.incomingDraft.title}
                          </span>
                          <MemoryKindBadge kind={conflict.incomingDraft.kind} />
                        </div>
                        <pre className="text-xs text-foreground/85 whitespace-pre-wrap break-words font-sans leading-relaxed max-h-48 overflow-auto">
                          {conflict.incomingDraft.content}
                        </pre>
                      </div>
                    </div>

                    {isMerging ? (
                      <div className="rounded-lg bg-muted p-3 space-y-2.5">
                        <Input
                          disabled={locked}
                          value={mergedTitle}
                          onChange={(e) => setMergedTitle(e.target.value)}
                          placeholder="合并后的记忆标题"
                        />
                        <Textarea
                          disabled={locked}
                          value={mergedContent}
                          onChange={(e) => setMergedContent(e.target.value)}
                          rows={6}
                          className="text-xs leading-relaxed"
                          placeholder="编辑合并后的最终规则内容"
                        />
                        <div className="flex items-center justify-end gap-2">
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={locked}
                            onClick={() => setMergingConflictId(null)}
                          >
                            取消
                          </Button>
                          <Button
                            size="sm"
                            disabled={locked || !mergedTitle.trim() || !mergedContent.trim()}
                            onClick={() => {
                              if (conflict.existingSnapshot.pinned) {
                                setOverrideConflictTarget({ conflict, strategy: "merge" })
                              } else {
                                void executeConflictResolve(conflict, "merge", false)
                              }
                            }}
                          >
                            {isBusy && <Spinner data-icon="inline-start" />}
                            保存合并结果
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                        <Button size="sm" variant="secondary" disabled={locked}
                          onClick={() => void executeConflictResolve(conflict, "keep_both")}>
                          {isEnglish ? "Keep both" : "两者共存"}
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={locked}
                          onClick={() => void executeConflictResolve(conflict, "keep_old", false)}
                        >
                          {isBusy && <Spinner data-icon="inline-start" />}
                          保留原有记忆
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={locked}
                          onClick={() => {
                            setMergingConflictId(conflict.id)
                            setMergedTitle(conflict.existingSnapshot.title)
                            setMergedContent(
                              `${conflict.existingSnapshot.content}\n\n---\n${conflict.incomingDraft.content}`,
                            )
                          }}
                        >
                          <GitMergeIcon className="size-3.5" />
                          手动合并
                        </Button>
                        <Button
                          size="sm"
                          disabled={locked}
                          onClick={() => {
                            if (conflict.existingSnapshot.pinned) {
                              setOverrideConflictTarget({ conflict, strategy: "keep_new" })
                            } else {
                              void executeConflictResolve(conflict, "keep_new", false)
                            }
                          }}
                        >
                          {isBusy && <Spinner data-icon="inline-start" />}
                          采用新版覆盖
                        </Button>
                      </div>
                    )}
                  </CardContent>
                </Card>
              )
            })}
          </div>
        </section>
      )}

      {/* 代码已变更 (Stale) 清单 */}
      {staleItems.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangleIcon className="size-4 text-warning-foreground" />
              <h3 className="px-1 text-xs font-medium text-muted-foreground">代码变更待核验 ({staleItems.length})</h3>
            </div>
            <Label className="cursor-pointer text-xs font-normal text-muted-foreground">
              <Checkbox
                checked={staleItems.length > 0 && selectedIds.length === staleItems.length}
                onCheckedChange={() => handleToggleAll()}
              />
              <span>全选当前列表</span>
            </Label>
          </div>

          <div className="space-y-2.5">
            {staleItems.map((item) => {
              const checked = selectedIds.includes(item.id)
              return (
                <Card
                  variant="surface"
                  key={item.id}
                  className={cn(
                    "transition-colors",
                    checked && "ring-1 ring-primary/50 bg-accent",
                  )}
                >
                  <CardContent className="p-3.5 flex items-start gap-3">
                    <Checkbox
                      aria-label={`选择 ${item.title}`}
                      className="mt-1 shrink-0"
                      checked={checked}
                      onCheckedChange={() => handleToggleSelect(item.id)}
                    />
                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <button
                            type="button"
                            onClick={() => onOpenEntry(item)}
                            className="text-sm font-medium text-foreground hover:underline text-left truncate"
                          >
                            {item.title}
                          </button>
                          <MemoryScopeBadge scope={item.scope} />
                          <MemoryPinnedBadge pinned={item.pinned} />
                        </div>
                        <span className="text-xs text-muted-foreground shrink-0">
                          {formatMemoryRelativeTime(item.updatedAt)}
                        </span>
                      </div>

                      <p className="text-xs text-muted-foreground line-clamp-2">{item.abstract}</p>

                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        {item.baselineCommit && (
                          <span className="inline-flex items-center gap-1 font-mono bg-muted px-1.5 py-0.5 rounded">
                            <GitCommitHorizontalIcon className="size-3" />
                            {item.baselineCommit.slice(0, 7)}
                            {item.currentHeadCommit ? ` → ${item.currentHeadCommit.slice(0, 7)}` : ""}
                          </span>
                        )}
                        {(item.staleChangedFiles ?? []).slice(0, 3).map((file) => (
                          <code
                            key={file}
                            className="bg-warning-soft text-warning-foreground px-1.5 py-0.5 rounded text-[11px]"
                          >
                            {file}
                          </code>
                        ))}
                        {item.moreFilesCount > 0 && (
                          <span>等共 {(item.staleChangedFiles?.length ?? 0) + item.moreFilesCount} 个变更文件</span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-2 pt-0.5">
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={!!busyKey}
                          onClick={() => onOpenEntry(item)}
                        >
                          查看与编辑
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={!!busyKey}
                          onClick={() => void handleRefreshSingle(item)}
                        >
                          <CheckIcon className="size-3.5" />
                          验证仍有效
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          className="text-destructive hover:text-destructive"
                          disabled={!!busyKey}
                          onClick={() => {
                            if (item.pinned) {
                              setSingleForgetTarget(item)
                            } else {
                              void runForgetSingle(item, false)
                            }
                          }}
                        >
                          <Trash2Icon className="size-3.5" />
                          遗忘
                        </Button>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              )
            })}
          </div>
        </section>
      )}

      {/* 多选悬浮操作栏 */}
      {selectedIds.length > 0 && (
        <div className="sticky bottom-3 z-20 mx-auto max-w-2xl rounded-xl bg-popover/98 shadow-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs font-medium text-foreground">
            {isEnglish ? (
              <span data-i18n-ignore="true">
                Selected <strong>{selectedIds.length}</strong> stale{" "}
                {selectedIds.length === 1 ? "memory" : "memories"}
                {batchContainsPinned && (
                  <span className="ml-2 text-warning-foreground">(includes pinned rules)</span>
                )}
              </span>
            ) : (
              <>
                已选择 <strong>{selectedIds.length}</strong> 条过期记忆
                {batchContainsPinned && (
                  <span className="ml-2 text-warning-foreground">（含已置顶）</span>
                )}
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" onClick={() => setSelectedIds([])}>
              取消选择
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={Boolean(busyKey)}
              onClick={() => void handleBatchRefresh()}
            >
              批量标为有效
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={Boolean(busyKey)}
              onClick={() => {
                if (selectedIds.length > 1 || batchContainsPinned) {
                  setConfirmBatchForgetOpen(true)
                } else {
                  void runBatchForget()
                }
              }}
            >
              批量遗忘 ({selectedIds.length})
            </Button>
          </div>
        </div>
      )}

      {/* 批量遗忘 / 置顶二次确认弹窗 */}
      <ConfirmAlertDialog
        open={confirmBatchForgetOpen}
        onOpenChange={setConfirmBatchForgetOpen}
        title={batchContainsPinned ? "包含置顶记忆，确认批量遗忘？" : "确认批量遗忘过期记忆？"}
        description={
          batchContainsPinned
            ? `选中的 ${selectedIds.length} 条记忆中包含「已置顶」长期约束。遗忘后将立即从上下文召回中移除（30 天内可在回收站恢复）。`
            : `将把选中的 ${selectedIds.length} 条记忆移入回收站，保留 30 天后自动清理。`
        }
        confirmLabel="确认批量遗忘"
        pending={busyKey === "batch-forget"}
        onConfirm={runBatchForget}
      />

      <ConfirmAlertDialog
        open={Boolean(singleForgetTarget)}
        onOpenChange={(open) => {
          if (!open) setSingleForgetTarget(null)
        }}
        title="确认遗忘置顶记忆？"
        description={
          singleForgetTarget
            ? `「${singleForgetTarget.title}」已置顶并强制注入相关对话。移入回收站后将停止生效，30 天内可恢复。`
            : ""
        }
        confirmLabel="确认遗忘"
        pending={Boolean(singleForgetTarget && busyKey === `forget:${singleForgetTarget.id}`)}
        onConfirm={() => {
          if (singleForgetTarget) return runForgetSingle(singleForgetTarget, true)
        }}
      />

      <ConfirmAlertDialog
        open={Boolean(overrideConflictTarget)}
        onOpenChange={(open) => {
          if (!open) setOverrideConflictTarget(null)
        }}
        title="覆写已置顶记忆确认"
        description="原有记忆已被用户置顶为强约束规则。确认使用新版或合并结果替换原有置顶记忆吗？"
        confirmLabel="确认替换"
        pending={Boolean(overrideConflictTarget && busyKey === `conflict:${overrideConflictTarget.conflict.id}`)}
        onConfirm={() => {
          if (overrideConflictTarget) {
            return executeConflictResolve(
              overrideConflictTarget.conflict,
              overrideConflictTarget.strategy,
              true,
            )
          }
        }}
      />
    </div>
  )
}
