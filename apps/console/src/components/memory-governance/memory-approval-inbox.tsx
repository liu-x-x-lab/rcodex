import { Empty } from "@/components/ui/empty"
import * as React from "react"
import {
  CheckIcon,
  ChevronRightIcon,
  PencilIcon,
  RotateCcwIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  XIcon,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import { useI18n } from "@/lib/i18n"
import {
  CONSTITUTION_TYPE_LABELS,
  memoryV2Api,
  type ConstitutionProposal,
} from "@/lib/memory-api"
import { cn } from "@/lib/utils"
import {
  MemoryKindBadge,
  MemoryProposalTypeBadge,
  formatMemoryRelativeTime,
} from "./memory-domain-badge"

interface DiffLine {
  type: "add" | "del" | "context"
  text: string
}

function buildLineDiff(beforeText: string, afterText: string): DiffLine[] {
  const beforeLines = beforeText ? beforeText.split("\n") : []
  const afterLines = afterText ? afterText.split("\n") : []

  if (beforeLines.length === 0) {
    return afterLines.map((text) => ({ type: "add", text }))
  }
  if (afterLines.length === 0) {
    return beforeLines.map((text) => ({ type: "del", text }))
  }

  // LCS 行级对比：提案篇幅通常 < 300 行，超过上限时退化为前后对照块保证交互零卡顿
  if (beforeLines.length * afterLines.length > 40_000) {
    return [
      ...beforeLines.map((text): DiffLine => ({ type: "del", text })),
      ...afterLines.map((text): DiffLine => ({ type: "add", text })),
    ]
  }

  const m = beforeLines.length
  const n = afterLines.length
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (beforeLines[i] === afterLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1])
      }
    }
  }

  const result: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (beforeLines[i] === afterLines[j]) {
      result.push({ type: "context", text: beforeLines[i] })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      result.push({ type: "del", text: beforeLines[i] })
      i++
    } else {
      result.push({ type: "add", text: afterLines[j] })
      j++
    }
  }
  while (i < m) {
    result.push({ type: "del", text: beforeLines[i++] })
  }
  while (j < n) {
    result.push({ type: "add", text: afterLines[j++] })
  }
  return result
}

function isEditableElementFocused(): boolean {
  const el = document.activeElement
  if (!el) return false
  const tag = el.tagName
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true
  if ((el as HTMLElement).isContentEditable) return true
  if (el.closest('[role="dialog"], [role="alertdialog"]')) return true
  return false
}

export function MemoryApprovalInbox({
  refreshTick,
  highlightProposalId,
  onMutated,
}: {
  refreshTick: number
  highlightProposalId?: string
  onMutated: () => void
}) {
  const { isEnglish } = useI18n()
  const [items, setItems] = React.useState<ConstitutionProposal[]>([])
  const [total, setTotal] = React.useState(0)
  const [nextCursor, setNextCursor] = React.useState<string | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [loadingMore, setLoadingMore] = React.useState(false)
  const [selectedIndex, setSelectedIndex] = React.useState(0)
  const [busyId, setBusyId] = React.useState<string | null>(null)

  const [editingId, setEditingId] = React.useState<string | null>(null)
  const [editedTitle, setEditedTitle] = React.useState("")
  const [editedContent, setEditedContent] = React.useState("")

  const [rejectingId, setRejectingId] = React.useState<string | null>(null)
  const [rejectReason, setRejectReason] = React.useState("")
  const [blockSimilar, setBlockSimilar] = React.useState(true)

  const loadProposals = React.useCallback(async (cursor?: string, append = false) => {
    if (append) {
      setLoadingMore(true)
    } else {
      setLoading(true)
    }
    try {
      const res = await memoryV2Api.listProposals({
        status: "pending_approval",
        cursor,
        limit: 20,
      })
      setItems((prev) => (append ? [...prev, ...res.items] : res.items))
      setNextCursor(res.nextCursor)
      setTotal(res.total)
      if (!append) {
        if (highlightProposalId) {
          const idx = res.items.findIndex((p) => p.id === highlightProposalId)
          setSelectedIndex(idx >= 0 ? idx : 0)
        } else {
          setSelectedIndex(0)
        }
      }
    } catch (error) {
      toast.add({
        title: "加载待审提案失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
    } finally {
      setLoading(false)
      setLoadingMore(false)
    }
  }, [highlightProposalId])

  React.useEffect(() => {
    void loadProposals()
  }, [loadProposals, refreshTick])

  const handleRevert = React.useCallback(
    async (proposal: ConstitutionProposal) => {
      if (!proposal.rollbackToken) return
      try {
        await memoryV2Api.revertProposal(proposal.id, proposal.rollbackToken)
        toast.add({
          title: "已撤销本次批准",
          description: `提案「${proposal.title}」已回到待审批队列，目标文件已还原。`,
          type: "info",
        })
        await loadProposals()
        onMutated()
      } catch (error) {
        toast.add({
          title: "撤销审批失败",
          description: error instanceof Error ? error.message : String(error),
          type: "error",
        })
      }
    },
    [loadProposals, onMutated],
  )

  const handleApprove = React.useCallback(
    async (proposal: ConstitutionProposal, useEdit = false) => {
      if (busyId) return
      setBusyId(proposal.id)
      try {
        const res = await memoryV2Api.decideProposal(proposal.id, {
          decision: useEdit ? "edit_approve" : "approve",
          editedTitle: useEdit ? editedTitle.trim() || proposal.title : undefined,
          editedContent: useEdit ? editedContent : undefined,
          expectedBeforeHash: proposal.diff.beforeHash,
        })
        setEditingId(null)
        setItems((prev) => prev.filter((item) => item.id !== proposal.id))
        setTotal((prev) => Math.max(0, prev - 1))
        onMutated()

        const decided = res.proposal
        toast.add({
          title: useEdit ? "已按修订内容批准生效" : "已批准并写入目标规范",
          description: `「${decided.title}」已生效（10 分钟内可撤销）。`,
          type: "success",
          timeout: 8000,
          actionProps: decided.rollbackToken
            ? {
                children: (
                  <span className="inline-flex items-center gap-1">
                    <RotateCcwIcon className="size-3" />
                    撤销
                  </span>
                ),
                onClick: () => void handleRevert(decided),
              }
            : undefined,
        })
      } catch (error) {
        toast.add({
          title: "批准失败",
          description: error instanceof Error ? error.message : String(error),
          type: "error",
        })
        void loadProposals()
      } finally {
        setBusyId(null)
      }
    },
    [busyId, editedContent, editedTitle, handleRevert, loadProposals, onMutated],
  )

  const handleReject = React.useCallback(
    async (proposal: ConstitutionProposal) => {
      if (busyId) return
      setBusyId(proposal.id)
      try {
        await memoryV2Api.decideProposal(proposal.id, {
          decision: "reject",
          blockSimilar,
          rejectReason: rejectReason.trim() || undefined,
        })
        setRejectingId(null)
        setRejectReason("")
        setBlockSimilar(true)
        setItems((prev) => prev.filter((item) => item.id !== proposal.id))
        setTotal((prev) => Math.max(0, prev - 1))
        onMutated()
        toast.add({
          title: "已驳回提案",
          description: blockSimilar
            ? "已记录防复燃指纹，同类建议短期内不会再次打扰。"
            : "提案已驳回。",
          type: "info",
        })
      } catch (error) {
        toast.add({
          title: "驳回失败",
          description: error instanceof Error ? error.message : String(error),
          type: "error",
        })
      } finally {
        setBusyId(null)
      }
    },
    [blockSimilar, busyId, onMutated, rejectReason],
  )

  const beginEdit = React.useCallback((proposal: ConstitutionProposal) => {
    setRejectingId(null)
    setEditingId(proposal.id)
    setEditedTitle(proposal.title)
    setEditedContent(proposal.diff.afterText)
  }, [])

  const beginReject = React.useCallback((proposal: ConstitutionProposal) => {
    setEditingId(null)
    setRejectingId(proposal.id)
    setRejectReason("")
    setBlockSimilar(true)
  }, [])

  // 键盘流：仅在焦点不在表单输入或弹窗内时响应 J/K/A/E/R
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (isEditableElementFocused()) return
      if (items.length === 0) return

      const key = event.key.toLowerCase()
      const current = items[Math.min(selectedIndex, items.length - 1)]
      if (!current) return

      if (key === "j") {
        event.preventDefault()
        setSelectedIndex((prev) => Math.min(items.length - 1, prev + 1))
      } else if (key === "k") {
        event.preventDefault()
        setSelectedIndex((prev) => Math.max(0, prev - 1))
      } else if (key === "a") {
        event.preventDefault()
        void handleApprove(current, false)
      } else if (key === "e") {
        event.preventDefault()
        beginEdit(current)
      } else if (key === "r") {
        event.preventDefault()
        beginReject(current)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [beginEdit, beginReject, handleApprove, items, selectedIndex])

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-muted-foreground gap-2 text-sm">
        <Spinner />
        <span>正在加载待审批变更…</span>
      </div>
    )
  }

  if (items.length === 0) {
    return (
      <Empty className="tonal-surface border-0 flex flex-col items-center justify-center py-14 text-center gap-3">
          <div className="size-11 rounded-full bg-success-soft text-success-foreground flex items-center justify-center">
            <ShieldCheckIcon className="size-5" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-medium text-foreground">当前没有待审批的规则或人设变更</p>
          </div>
        </Empty>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        {isEnglish ? (
          <span data-i18n-ignore="true">
            <strong className="text-foreground">{total}</strong> high-impact memory{" "}
            {total === 1 ? "change" : "changes"} pending approval
          </span>
        ) : (
          <span>
            共 <strong className="text-foreground">{total}</strong> 条高影响记忆变更等待审批
          </span>
        )}
        {isEnglish ? (
          <span data-i18n-ignore="true" className="hidden sm:inline">
            Shortcuts: <kbd className="rounded px-1 py-0.5 text-[11px]">J</kbd>/
            <kbd className="rounded px-1 py-0.5 text-[11px]">K</kbd> navigate ·{" "}
            <kbd className="rounded px-1 py-0.5 text-[11px]">A</kbd> approve ·{" "}
            <kbd className="rounded px-1 py-0.5 text-[11px]">E</kbd> edit ·{" "}
            <kbd className="rounded px-1 py-0.5 text-[11px]">R</kbd> reject
          </span>
        ) : (
          <span className="hidden sm:inline">
            快捷键：<kbd className="rounded px-1 py-0.5 text-[11px]">J</kbd>/
            <kbd className="rounded px-1 py-0.5 text-[11px]">K</kbd> 切换 ·{" "}
            <kbd className="rounded px-1 py-0.5 text-[11px]">A</kbd> 批准 ·{" "}
            <kbd className="rounded px-1 py-0.5 text-[11px]">E</kbd> 编辑 ·{" "}
            <kbd className="rounded px-1 py-0.5 text-[11px]">R</kbd> 驳回
          </span>
        )}
      </div>

      <div className="space-y-4">
        {items.map((proposal, index) => {
          const isSelected = index === selectedIndex
          const isEditing = editingId === proposal.id
          const isRejecting = rejectingId === proposal.id
          const isBusy = busyId === proposal.id
          const diffLines = buildLineDiff(proposal.diff.beforeText, proposal.diff.afterText)

          return (
            <Card
              variant="surface"
              key={proposal.id}
              onClick={() => setSelectedIndex(index)}
              className={cn(
                "transition-colors",
                isSelected && "ring-1 ring-primary/40",
                proposal.targetType === "pinned_override" && "bg-warning-soft",
              )}
            >
              <CardHeader className="pb-3 gap-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <MemoryProposalTypeBadge targetType={proposal.targetType} />
                      <MemoryKindBadge kind={proposal.kind} />
                      {proposal.targetType === "pinned_override" && (
                        <Badge variant="warning" className="gap-1 text-[11px] rounded-[5px]">
                          <ShieldAlertIcon className="size-3" />
                          <span>涉及置顶记忆</span>
                        </Badge>
                      )}
                      <span className="text-xs text-muted-foreground">
                        {formatMemoryRelativeTime(proposal.createdAt)}
                      </span>
                    </div>
                    <CardTitle className="text-[15px] leading-snug">{proposal.title}</CardTitle>
                    <CardDescription className="text-xs">
                      目标类型：{CONSTITUTION_TYPE_LABELS[proposal.targetType]}
                      {proposal.targetFilePath ? ` · 文件：${proposal.targetFilePath}` : ""}
                      {proposal.targetUri ? ` · 路径：${proposal.targetUri}` : ""}
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>

              <CardContent className="space-y-3">
                {/* 提炼理由与来源证据 */}
                <div className="rounded-lg bg-muted/40 p-3 space-y-1.5 text-xs">
                  <p className="text-foreground font-medium">提炼依据：{proposal.rationale}</p>
                  {proposal.evidence.sourceMessageExcerpt && (
                    <p className="text-muted-foreground line-clamp-2">
                      来源原话：“{proposal.evidence.sourceMessageExcerpt}”
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-3 text-muted-foreground pt-0.5">
                    {typeof proposal.evidence.hitCount7d === "number" && (
                      <span>近 7 天命中 {proposal.evidence.hitCount7d} 次</span>
                    )}
                    {proposal.impactScope.affectedBots.length > 0 && (
                      <span>影响成员：{proposal.impactScope.affectedBots.join("、")}</span>
                    )}
                    {proposal.impactScope.affectedProjects.length > 0 && (
                      <span>影响项目：{proposal.impactScope.affectedProjects.join("、")}</span>
                    )}
                  </div>
                </div>

                {/* 红绿 Diff 对比区（或行内编辑模式） */}
                {isEditing ? (
                  <FieldGroup className="gap-3 rounded-lg bg-muted p-3">
                    <Field>
                      <FieldLabel className="text-xs text-muted-foreground">规范标题</FieldLabel>
                      <Input
                        value={editedTitle}
                        onChange={(e) => setEditedTitle(e.target.value)}
                        placeholder="输入规范标题"
                      />
                    </Field>
                    <Field>
                      <FieldLabel className="text-xs text-muted-foreground">
                        修订后内容（将直接替换本次提议文本）
                      </FieldLabel>
                      <Textarea
                        value={editedContent}
                        onChange={(e) => setEditedContent(e.target.value)}
                        rows={8}
                        className="font-mono text-xs leading-relaxed"
                      />
                    </Field>
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={isBusy}
                        onClick={() => setEditingId(null)}
                      >
                        取消编辑
                      </Button>
                      <Button
                        size="sm"
                        disabled={isBusy || !editedContent.trim()}
                        onClick={() => void handleApprove(proposal, true)}
                      >
                        {isBusy && <Spinner data-icon="inline-start" />}
                        保存并批准生效
                      </Button>
                    </div>
                  </FieldGroup>
                ) : (
                  <div
                    role="region"
                    aria-label="变更内容对比"
                    className="rounded-lg bg-muted overflow-hidden font-mono text-xs"
                  >
                    <div className="flex items-center justify-between px-3 py-1.5 bg-muted/60 border-b border-border text-[11px] text-muted-foreground">
                      <span>{proposal.diff.beforeText ? "修改前后对比" : "新增内容预览"}</span>
                      {proposal.diff.patchSummary && <span>{proposal.diff.patchSummary}</span>}
                    </div>
                    <div className="max-h-72 overflow-auto divide-y divide-border/40 bg-background">
                      {diffLines.map((line, lineIdx) => (
                        <div
                          key={lineIdx}
                          className={cn(
                            "flex items-start leading-relaxed",
                            line.type === "add" &&
                              "bg-[var(--memory-diff-add-bg)] text-[var(--memory-diff-add-fg)]",
                            line.type === "del" &&
                              "bg-[var(--memory-diff-del-bg)] text-[var(--memory-diff-del-fg)]",
                            line.type === "context" && "text-muted-foreground",
                          )}
                        >
                          <span
                            className={cn(
                              "w-8 shrink-0 select-none text-center py-0.5 border-r border-border/40 font-semibold",
                              line.type === "add" && "bg-[var(--memory-diff-add-gutter)]",
                              line.type === "del" && "bg-[var(--memory-diff-del-gutter)]",
                            )}
                            aria-hidden="true"
                          >
                            {line.type === "add" ? "+" : line.type === "del" ? "-" : " "}
                          </span>
                          <span className="sr-only">
                            {line.type === "add" ? "新增：" : line.type === "del" ? "删除：" : ""}
                          </span>
                          <pre className="px-3 py-0.5 whitespace-pre-wrap break-all flex-1 font-mono">
                            {line.text || " "}
                          </pre>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 驳回原因与防复燃选项 */}
                {isRejecting && (
                  <FieldGroup className="gap-2.5 rounded-lg bg-destructive-soft/40 p-3">
                    <Field>
                      <FieldLabel className="text-xs text-foreground">
                        驳回原因（可选，用于记录归档）
                      </FieldLabel>
                      <Input
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder="例如：这是临时调试方案，不适合固化为长期规范"
                      />
                    </Field>
                    <Label className="cursor-pointer text-xs font-normal text-foreground">
                      <Checkbox
                        checked={blockSimilar}
                        onCheckedChange={setBlockSimilar}
                      />
                      <span>7 天内不再重复提炼同类建议（写入防复燃指纹）</span>
                    </Label>
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={isBusy}
                        onClick={() => setRejectingId(null)}
                      >
                        取消
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={isBusy}
                        onClick={() => void handleReject(proposal)}
                      >
                        {isBusy && <Spinner data-icon="inline-start" />}
                        确认驳回
                      </Button>
                    </div>
                  </FieldGroup>
                )}

                {/* 主操作区 */}
                {!isEditing && !isRejecting && (
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    <Button
                      size="sm"
                      variant="secondary"
                      className="text-destructive hover:text-destructive"
                      disabled={isBusy}
                      onClick={() => beginReject(proposal)}
                    >
                      <XIcon className="size-3.5" />
                      驳回
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={isBusy}
                      onClick={() => beginEdit(proposal)}
                    >
                      <PencilIcon className="size-3.5" />
                      编辑后批准
                    </Button>
                    <Button
                      size="sm"
                      disabled={isBusy}
                      onClick={() => void handleApprove(proposal, false)}
                    >
                      {isBusy ? (
                        <Spinner data-icon="inline-start" />
                      ) : (
                        <CheckIcon className="size-3.5" />
                      )}
                      批准并生效
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          )
        })}
      </div>

      {nextCursor && (
        <div className="flex justify-center pt-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={loadingMore}
            onClick={() => void loadProposals(nextCursor, true)}
          >
            {loadingMore && <Spinner data-icon="inline-start" />}
            加载更多待审批提案
            <ChevronRightIcon className="size-3.5" />
          </Button>
        </div>
      )}
    </div>
  )
}
