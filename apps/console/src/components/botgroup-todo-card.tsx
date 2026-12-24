import { memo, useState, type ReactNode } from "react"
import { BugIcon, FileTextIcon } from "lucide-react"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import type { Todo } from "@/lib/botgroup-todo"
import { TodoAttachments, type TodoPreview } from "./botgroup-todo-attachments"
import { Button } from "./ui/button"
import { ConfirmAlertDialog } from "./ui/alert-dialog"
import { Checkbox } from "./ui/checkbox"
import { StatusDot, MetaText } from "./ui/tag-meta"
import { Tooltip, TooltipTrigger, TooltipContent } from "./ui/tooltip"
function Hint({ label, children }: { label?: string; children: ReactNode }) {
  if (!label) return children
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex" tabIndex={0} />}>
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
export type TodoAction =
  "note" | "ready" | "done" | "edit" | "delete" | "dispatch" | "jump"
// 录入区连续输入时，未变化的卡片不重复构建。
export const TodoCard = memo(function TodoCard({
  item: x,
  group,
  preview,
  busy,
  noLead,
  label,
  isNext,
  draftLocked,
  editing,
  onAction,
}: {
  item: Todo
  group: string
  preview: (value: TodoPreview) => void
  busy: boolean
  noLead?: string
  label: string
  isNext: boolean
  draftLocked: boolean
  editing: boolean
  onAction: (item: Todo, action: TodoAction) => void
}) {
  const { t } = useI18n()
  const [expanded, show] = useState(false)
  const [confirmFinish, setConfirmFinish] = useState(false)
  const done = x.status === "done",
    running = x.status === "in_progress",
    paused = x.status === "interrupted",
    queued = x.status === "ready"

  const editHint = draftLocked ? t("请先提交或清空顶部输入") : undefined
  const move = (status: "note" | "ready" | "done") => onAction(x, status)
  const dispatch = (
    <Hint label={noLead}>
      <Button
        size="xs"
        disabled={busy || !!noLead}
        variant={queued || paused ? "secondary" : "ghost"}
        onClick={() => onAction(x, "dispatch")}
      >
        {t(paused ? "重试交办" : "交给 Lead")}
      </Button>
    </Hint>
  )
  return (
    <article
      key={x.id}
      className={cn(
        "relative grid min-w-0 grid-cols-1 gap-2 overflow-hidden rounded-xl bg-card p-3 pl-3.5 text-card-foreground shadow-[var(--surface-shadow)]",
        done && "opacity-65 focus-within:opacity-100 hover:opacity-100"
      )}
    >
      {(paused || queued || running) && (
        <span
          className={cn(
            "absolute inset-y-0 left-0 w-[2.5px]",
            paused ? "bg-warning-foreground" : "bg-[var(--brand-dot)]"
          )}
        />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <MetaText
          className={x.category === "bug" ? "text-destructive-foreground" : ""}
        >
          {x.category === "bug" ? <BugIcon /> : <FileTextIcon />}
          {x.category === "bug" ? "Bug" : t("需求")}
        </MetaText>
        <MetaText
          className={cn(
            "font-mono",
            x.priority === "P0" &&
              "rounded bg-destructive-soft px-1 text-destructive-foreground"
          )}
        >
          {x.priority}
        </MetaText>
        <StatusDot tone={done ? "success" : paused ? "warning" : "muted"}>
          {x.queuedForDispatch ? t("排队中") : label}
        </StatusDot>
        {isNext && (
          <MetaText className="text-foreground">
            <span className="size-1.5 rounded-full bg-[var(--brand-dot)]" />
            {t("下个自动推进")}
          </MetaText>
        )}
      </div>
      <div className="flex items-start gap-2">
        <Hint label={running ? t("推进中，请查看群聊") : undefined}>
          <Checkbox
            className="mt-0.5"
            checked={done}
            disabled={busy || running}
            aria-label={t(done ? "取消完成" : "标记完成")}
            onCheckedChange={() => move(done ? "note" : "done")}
          />
        </Hint>
        <div
          className="min-w-0 flex-1 text-sm wrap-anywhere"
          data-i18n-ignore="true"
        >
          <p className={cn("font-medium", done && "line-through")}>{x.title}</p>
          {x.description && (
            <button
              className={cn(
                "mt-1 w-full text-left text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground",
                !expanded && "line-clamp-2"
              )}
              aria-expanded={expanded}
              onClick={() => show(!expanded)}
            >
              {x.description}
            </button>
          )}
          {x.lastRunSummary && (
            <p className="mt-1 text-xs text-muted-foreground">
              {x.lastRunSummary}
            </p>
          )}
        </div>
      </div>
      <TodoAttachments group={group} items={x.attachments} preview={preview} />
      <div className="flex flex-wrap items-center gap-1">
        {!done && !running && (
          <>
            {(queued || paused) && dispatch}
            <Button
              disabled={busy}
              size="xs"
              variant={queued || paused ? "ghost" : "secondary"}
              onClick={() => move(queued ? "note" : "ready")}
            >
              {t(queued ? "移回仅记录" : paused ? "重置待推进" : "设为待推进")}
            </Button>
            {!queued && !paused && dispatch}
          </>
        )}
        {!!x.linkedMessageSeq && (
          <Button
            size="xs"
            variant="secondary"
            onClick={() => {
              onAction(x, "jump")
            }}
          >
            {t("查看群聊")} ›
          </Button>
        )}
        {running && (
          <Button
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={() => (x.lastRunSummary ? move("done") : setConfirmFinish(true))}
          >
            {t("标记完成")}
          </Button>
        )}
        <ConfirmAlertDialog
          open={confirmFinish}
          onOpenChange={setConfirmFinish}
          title={t("手动标记为已完成？")}
          description={t("当前条目仍处于推进中。若实际执行已结束或卡住，可手动归档为已完成。")}
          confirmLabel={t("标记完成")}
          onConfirm={() => {
            setConfirmFinish(false)
            move("done")
          }}
        />
        {!running && (
          <div className="ml-auto flex items-center gap-1">
            {!done && (
              <Hint label={editHint}>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy || !!editHint}
                  onClick={() => {
                    onAction(x, "edit")
                  }}
                >
                  {t("编辑")}
                </Button>
              </Hint>
            )}
            <Button
              size="xs"
              variant="ghost"
              className="text-muted-foreground hover:text-destructive-foreground"
              disabled={busy || editing}
              onClick={() => onAction(x, "delete")}
            >
              {t("删除")}
            </Button>
          </div>
        )}
      </div>
    </article>
  )
})
