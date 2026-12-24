import * as React from "react"
import { SparklesIcon } from "lucide-react"
import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { useI18n } from "@/lib/i18n"
import {
  memoryV2Api,
  type ConflictAction,
  type MemoryConflict,
} from "@/lib/memory-api"

type Plan = { action: ConflictAction; all: boolean }

export function MemoryConflictActions({
  conflicts,
  total,
  projectId,
  selected,
  setSelected,
  disabled,
  busyKey,
  setBusyKey,
  onMutated,
}: {
  conflicts: MemoryConflict[]
  total: number
  projectId?: string
  selected: string[]
  setSelected: (ids: string[]) => void
  disabled: boolean
  busyKey: string | null
  setBusyKey: (key: string | null) => void
  onMutated: () => void
}) {
  const { isEnglish: en } = useI18n()
  const [plan, setPlan] = React.useState<Plan | null>(null)
  const pending = React.useRef(false)
  const eligible = conflicts
    .filter((c) => !c.existingSnapshot.pinned)
    .map((c) => c.id)
  const locked = disabled || !!busyKey
  const labels = {
    keep_both: en ? "Keep both" : "批量共存",
    keep_old: en ? "Keep existing" : "批量保留旧条",
    keep_new: en ? "Use incoming" : "批量采用新条",
  }
  const protection = en ? "Pinned rules are skipped." : "批量操作跳过置顶铁律。"
  const scope = projectId
    ? en
      ? "this project"
      : "当前项目"
    : en
      ? "all scopes"
      : "全部范围"
  const effect =
    plan?.action === "keep_old"
      ? en
        ? "Discard incoming drafts."
        : "将忽略新草稿，保留旧条。"
      : plan?.action === "keep_new"
        ? en
          ? "Incoming drafts will replace existing memories."
          : "将用新草稿覆盖旧条。"
        : en
          ? "Keep both versions."
          : "新旧两条记忆将同时保留。"

  async function submit(batch?: Plan) {
    if (locked || pending.current) return
    pending.current = true
    setBusyKey(batch ? "conflict-batch" : "conflict-clean")
    try {
      if (batch) {
        const result = await memoryV2Api.batchResolveMemoryConflicts({
          action: batch.action,
          projectId,
          confirmOverridePinned: false,
          ...(batch.all
            ? { applyToAllOpen: true as const }
            : { conflictIds: selected }),
        })
        const { succeeded, skippedPinned, failed } = result
        setSelected(batch.all ? [] : failed.map((f) => f.conflictId))
        setPlan(null)
        toast.add({
          type: failed.length || skippedPinned ? "warning" : "success",
          title: en
            ? `Resolved ${succeeded} · Pinned skipped ${skippedPinned} · Failed ${failed.length}`
            : `已处理 ${succeeded} 条，跳过置顶 ${skippedPinned} 条，失败 ${failed.length} 条`,
          description: failed[0]?.reason,
        })
      } else {
        const { conflicts: report, skippedReason } =
          await memoryV2Api.runMemoryAutoGovern({
            projectId,
            cleanupOnly: false,
            maxStaleLlm: 0,
          })
        const resolved = report.keepBoth + report.keptExisting + report.replaced
        toast.add({
          type: skippedReason ? "warning" : "success",
          title: skippedReason
            ? en
              ? "Cleanup skipped. Try again later."
              : "本次未执行清理，请稍后重试"
            : en
              ? `Resolved ${resolved} · Duplicates ${report.deduped ?? 0} · Pending ${report.leftOpen}`
              : `已清理 ${resolved} 条冲突，去重 ${report.deduped ?? 0} 条，待确认 ${report.leftOpen} 条`,
        })
      }
      onMutated()
    } catch (error) {
      toast.add({
        type: "error",
        title: en ? "Could not process conflicts" : "冲突处理失败",
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      pending.current = false
      setBusyKey(null)
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl bg-muted/40 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={locked} onClick={() => void submit()}>
          {busyKey === "conflict-clean" ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <SparklesIcon data-icon="inline-start" />
          )}
          {en ? "Clean up false conflicts" : "智能清理伪冲突"}
        </Button>
        {total > 20 &&
          (["keep_both", "keep_old"] as const).map((action) => (
            <Button
              key={action}
              size="sm"
              variant="outline"
              disabled={locked}
              onClick={() => setPlan({ action, all: true })}
            >
              {action === "keep_both"
                ? en
                  ? "Keep both for all"
                  : "全部放行共存"
                : en
                  ? "Keep existing for all"
                  : "全部保留旧条"}
            </Button>
          ))}
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        <Label className="text-xs">
          <Checkbox
            checked={eligible.length > 0 && selected.length === eligible.length}
            indeterminate={
              selected.length > 0 && selected.length < eligible.length
            }
            disabled={locked || !eligible.length}
            onCheckedChange={(checked) => setSelected(checked ? eligible : [])}
          />
          {en ? "Select page" : "全选当前页"}
        </Label>
        {protection}
      </div>
      {selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs tabular-nums">
            {en ? `Selected ${selected.length}` : `已选 ${selected.length} 条`}
          </span>
          {(["keep_both", "keep_old", "keep_new"] as const).map((action) => (
            <Button
              key={action}
              size="sm"
              variant="outline"
              disabled={locked}
              onClick={() => setPlan({ action, all: false })}
            >
              {labels[action]}
            </Button>
          ))}
        </div>
      )}
      <ConfirmAlertDialog
        open={!!plan}
        onOpenChange={(open) => {
          if (!open) setPlan(null)
        }}
        title={
          plan?.all
            ? en
              ? `Process all open conflicts in ${scope}?`
              : `确认处理${scope}的全部未解决冲突？`
            : en
              ? `Process ${selected.length} selected conflicts?`
              : `确认处理已选的 ${selected.length} 条冲突？`
        }
        description={[
          effect,
          protection,
          plan?.all &&
            (en
              ? "Up to 200 per run, including other pages."
              : "包含其他页，每次最多处理 200 条。"),
        ]
          .filter(Boolean)
          .join(" ")}
        confirmLabel={plan ? labels[plan.action] : undefined}
        cancelLabel={en ? "Cancel" : "取消"}
        destructive={plan?.action !== "keep_both"}
        pending={busyKey === "conflict-batch"}
        onConfirm={() => {
          if (plan) return submit(plan)
        }}
      />
    </div>
  )
}
